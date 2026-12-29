"""Evidence retrieval: embed the question, fetch top-k chat-scoped chunks,
drop anything past the distance floor so weak matches never masquerade as
answers."""
import asyncio

from . import embeddings, store


async def retrieve_evidence(question: str, chat_id: str, user_id: str, settings) -> list[dict]:
    vectors = await asyncio.to_thread(embeddings.embed_texts, [question], settings)
    collection = store.get_collection(settings)
    result = await asyncio.to_thread(
        store.query_chat, collection, vectors[0], chat_id, user_id, settings.rag_top_k
    )
    docs = (result.get("documents") or [[]])[0]
    metas = (result.get("metadatas") or [[]])[0]
    distances = (result.get("distances") or [[]])[0]
    chunks = []
    for text, meta, dist in zip(docs, metas, distances):
        if dist is not None and dist > settings.rag_max_distance:
            continue
        meta = meta or {}
        pages = [p for p in str(meta.get("pages", "")).split(",") if p.strip().isdigit()]
        chunks.append({"text": text, "pages": pages, "distance": dist})
    return chunks
