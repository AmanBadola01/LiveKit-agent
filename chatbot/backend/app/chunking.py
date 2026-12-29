"""Recursive chunking: paragraphs first, then sentences, then words.

Each chunk carries the page span it came from so answers can cite pages.
Overlap preserves cross-boundary context; tiny tails merge upward instead of
becoming useless fragments.
"""
import re

SENTENCE_END = re.compile(r"(?<=[.!?])\s+")
MIN_CHUNK = 100


def _split_long(text: str, target: int) -> list[str]:
    """Split an oversize span on sentences, then words as last resort."""
    pieces = [p for p in SENTENCE_END.split(text) if p.strip()]
    if len(pieces) <= 1:
        words, out, buf = text.split(), [], ""
        for w in words:
            if len(buf) + len(w) + 1 > target and buf:
                out.append(buf)
                buf = ""
            buf = f"{buf} {w}".strip()
        if buf:
            out.append(buf)
        return out or [text]
    out, buf = [], ""
    for s in pieces:
        if len(buf) + len(s) + 1 > target and buf:
            out.append(buf)
            buf = ""
        buf = f"{buf} {s}".strip()
    if buf:
        out.append(buf)
    return out


def split_paragraphs(text: str, target: int = 1000, overlap: int = 150) -> list[str]:
    """Split running text into overlapping chunks near `target` chars."""
    paras = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    units: list[str] = []
    for p in paras:
        units.extend([p] if len(p) <= target else _split_long(p, target))
    chunks, buf = [], ""
    for u in units:
        if buf and len(buf) + len(u) + 2 > target:
            chunks.append(buf)
            tail = buf[-overlap:] if overlap else ""
            cut = tail.find(" ")
            buf = tail[cut + 1 :] if cut != -1 else tail
            buf = f"{buf} {u}".strip() if buf else u
        else:
            buf = f"{buf}\n\n{u}".strip() if buf else u
    if buf:
        if chunks and len(buf) < MIN_CHUNK:
            chunks[-1] = f"{chunks[-1]}\n\n{buf}"
        else:
            chunks.append(buf)
    return [c for c in chunks if c.strip()]


def chunk_pages(
    pages: list[tuple[int, str]], target: int = 1000, overlap: int = 150
) -> list[dict]:
    """Chunk [(page_no, text)] keeping page spans per chunk."""
    flat: list[tuple[int, str]] = []
    for page_no, text in pages:
        for para in (p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()):
            flat.append((page_no, para))
    chunks: list[dict] = []
    buf, buf_pages = "", []
    for page_no, para in flat:
        pieces = [para] if len(para) <= target else _split_long(para, target)
        for piece in pieces:
            if buf and len(buf) + len(piece) + 2 > target:
                chunks.append({"text": buf, "pages": buf_pages})
                tail = buf[-overlap:] if overlap else ""
                cut = tail.find(" ")
                buf = tail[cut + 1 :] if cut != -1 else tail
                buf_pages = buf_pages[-1:] if buf else []
                buf = f"{buf} {piece}".strip() if buf else piece
                buf_pages = sorted(set(buf_pages + [page_no]))
            else:
                buf = f"{buf}\n\n{piece}".strip() if buf else piece
                buf_pages = sorted(set(buf_pages + [page_no]))
    if buf:
        if chunks and len(buf) < MIN_CHUNK:
            chunks[-1]["text"] = f"{chunks[-1]['text']}\n\n{buf}"
            chunks[-1]["pages"] = sorted(set(chunks[-1]["pages"]) | set(buf_pages))
        else:
            chunks.append({"text": buf, "pages": buf_pages})
    return [c for c in chunks if c["text"].strip()]
