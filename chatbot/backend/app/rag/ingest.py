"""PDF ingest pipeline: extract -> clean -> chunk -> embed -> store.

Runs as a background task; every stage writes progress to the Document row
so the UI progress bar never goes blind. Heavy CPU work runs in threads so
chat streaming stays responsive.
"""
import asyncio
import logging
import re

from . import chunking, embeddings, store

log = logging.getLogger(__name__)

CONTROL_CHARS = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean_text(text: str) -> str:
    text = text.replace("-\n", "")
    text = CONTROL_CHARS.sub("", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _reading_order(blocks: list) -> list:
    """Sort PDF blocks into reading order, one column at a time.

    Single-column pages behave exactly like a plain top-to-bottom sort;
    two-column layouts read the left column first instead of interleaving
    lines. Full-width headings join the first column they overlap.
    """
    rects = [b for b in blocks if b[4] and b[4].strip()]
    columns: list[list] = []
    for b in sorted(rects, key=lambda b: b[0]):
        for col in columns:
            left = min(c[0] for c in col)
            right = max(c[2] for c in col)
            if b[0] <= right and b[2] >= left:
                col.append(b)
                break
        else:
            columns.append([b])
    columns.sort(key=lambda col: min(c[0] for c in col))
    ordered = []
    for col in columns:
        ordered.extend(sorted(col, key=lambda b: (round(b[1], 1), b[0])))
    return ordered


def extract_pages(file_bytes: bytes) -> list[tuple[int, str]]:
    import fitz  # lazy: only needed for ingestion

    pages: list[tuple[int, str]] = []
    with fitz.open(stream=file_bytes, filetype="pdf") as doc:
        if doc.needs_pass:
            raise ValueError("This PDF is password-protected.")
        for i, page in enumerate(doc, 1):
            blocks = _reading_order(page.get_text("blocks"))
            text = "\n".join(b[4] for b in blocks if b[4] and b[4].strip())
            cleaned = clean_text(text)
            if cleaned:
                pages.append((i, cleaned))
    if not pages:
        raise ValueError("No readable text found (scanned images need OCR).")
    return pages


async def _set_progress(session_factory, doc_id: str, **fields) -> None:
    from .. import chats as chat_service

    async with session_factory() as db:
        await chat_service.set_doc_progress(db, doc_id, fields)


async def ingest_pdf(doc_id: str, file_bytes: bytes, settings, session_factory) -> None:
    from .. import chats as chat_service

    try:
        await _set_progress(session_factory, doc_id, stage="extracting")
        pages = await asyncio.to_thread(extract_pages, file_bytes)
        if len(pages) > settings.max_pdf_pages:
            raise ValueError(f"Too long: {len(pages)} pages (max {settings.max_pdf_pages}).")
        await _set_progress(
            session_factory, doc_id,
            stage="chunking", total_pages=len(pages), processed_pages=len(pages),
            page_count=len(pages),
        )
        chunks = await asyncio.to_thread(
            chunking.chunk_pages, pages, settings.rag_chunk_target, settings.rag_chunk_overlap
        )
        if not chunks:
            raise ValueError("Nothing left to index after cleaning.")
        await _set_progress(session_factory, doc_id, stage="embedding", chunk_count=len(chunks))

        async with session_factory() as db:
            doc = await chat_service.get_document(db, doc_id)
            chat_id, user_id = doc.chat_id, doc.user_id
        vectors = await asyncio.to_thread(embeddings.embed_texts, [c["text"] for c in chunks], settings)
        collection = store.get_collection(settings)
        ids = [f"{doc_id}:{i}" for i in range(len(chunks))]
        metadatas = [
            {
                "chat_id": chat_id,
                "user_id": user_id,
                "doc_id": doc_id,
                "chunk_index": i,
                "pages": ",".join(str(p) for p in c["pages"]),
            }
            for i, c in enumerate(chunks)
        ]
        await asyncio.to_thread(
            store.upsert_chunks, collection, ids, vectors,
            [c["text"] for c in chunks], metadatas,
        )
        await _set_progress(session_factory, doc_id, stage="ready", status="ready")
    except Exception as exc:
        log.warning("Ingest failed for %s: %s", doc_id, exc)
        message = str(exc) if isinstance(exc, ValueError) else "Could not process this PDF."
        await _set_progress(session_factory, doc_id, stage="failed", status="failed", error=message)
