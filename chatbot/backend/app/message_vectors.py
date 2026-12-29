"""Index chat messages into pgvector and recall them for prompts."""
from __future__ import annotations

import logging

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from . import chat_message_vector as cmv
from .models import Chat, ChatMessageVector, Message
from .rag.chunking import split_paragraphs

log = logging.getLogger(__name__)


async def message_seq(db: AsyncSession, chat_id: str) -> int:
    q = select(func.count()).select_from(Message).where(Message.chat_id == chat_id)
    return int((await db.execute(q)).scalar() or 0)


async def index_message(
    db: AsyncSession,
    user_id: str,
    msg: Message,
    settings,
) -> list[ChatMessageVector]:
    """Chunk (if needed), insert rows, embed with BGE."""
    if not getattr(settings, "chat_vectors_enabled", False):
        return []
    content = (msg.content or "").strip()
    if not content:
        return []
    seq = await message_seq(db, msg.chat_id)
    target = settings.chat_vector_chunk_target
    overlap = settings.chat_vector_chunk_overlap
    if len(content) <= target:
        parts = [content]
    else:
        parts = split_paragraphs(content, target=target, overlap=overlap)
    rows: list[ChatMessageVector] = []
    for i, piece in enumerate(parts):
        row = ChatMessageVector(
            user_id=user_id,
            chat_id=msg.chat_id,
            message_id=msg.id,
            seq=seq,
            chunk_index=i,
            role=msg.role,
            content=piece[:8000],
        )
        db.add(row)
        rows.append(row)
    await db.flush()
    if rows and await cmv.search_enabled(db):
        try:
            from .rag.embeddings import embed_texts

            vecs = embed_texts([r.content for r in rows], settings)
            for row, vec in zip(rows, vecs):
                await cmv.set_embedding(db, row.id, vec)
        except Exception as exc:
            log.warning("Chat message embed failed for %s: %s", msg.id, exc)
    await db.commit()
    return rows


async def recall_for_prompt(
    db: AsyncSession,
    user_id: str,
    query_text: str,
    settings,
    *,
    current_chat_id: str | None = None,
) -> list[dict]:
    """Semantic hits from any chat for this user."""
    if not getattr(settings, "chat_vectors_enabled", False):
        return []
    if not (query_text or "").strip():
        return []
    min_chunks = settings.chat_vector_semantic_min_chunks
    q = select(func.count()).select_from(ChatMessageVector).where(
        ChatMessageVector.user_id == user_id
    )
    total = int((await db.execute(q)).scalar() or 0)
    if total < min_chunks:
        return []
    if settings.chat_vector_retrieval != "semantic":
        return []
    return await cmv.search_similar_chunks(
        db,
        user_id,
        query_text,
        top_k=settings.chat_vector_top_k,
        max_distance=settings.chat_vector_max_distance,
        settings=settings,
    )


def format_recall_for_prompt(hits: list[dict], max_chars: int) -> str:
    if not hits or max_chars < 20:
        return ""
    header = "Relevant from your past conversations:\n"
    budget = max_chars - len(header)
    if budget < 10:
        return ""
    lines: list[str] = []
    used = 0
    for h in hits:
        label = f"chat {h['chat_id'][:8]}…" if h.get("chat_id") else "past"
        prefix = f"- ({label}, {h.get('role', 'user')}): "
        body = (h.get("content") or "").strip()
        room = budget - used - len(prefix)
        if room < 1:
            break
        if len(body) > room:
            body = body[: max(room - 1, 1)].rstrip() + "…"
        line = prefix + body
        cost = len(line) + (1 if lines else 0)
        if used + cost > budget:
            break
        lines.append(line)
        used += cost
    if not lines:
        return ""
    return header + "\n".join(lines)


async def count_user_chunks(db: AsyncSession, user_id: str) -> int:
    q = select(func.count()).select_from(ChatMessageVector).where(
        ChatMessageVector.user_id == user_id
    )
    return int((await db.execute(q)).scalar() or 0)


async def delete_vectors_for_chat(db: AsyncSession, chat_id: str) -> None:
    await db.execute(delete(ChatMessageVector).where(ChatMessageVector.chat_id == chat_id))


async def backfill_from_messages(db: AsyncSession, settings, *, batch_size: int = 16) -> int:
    """Index messages that have no vector rows yet."""
    if not getattr(settings, "chat_vectors_enabled", False):
        return 0
    indexed = 0
    while True:
        result = await db.execute(
            text(
                """
                SELECT m.id FROM messages m
                JOIN chats c ON c.id = m.chat_id
                WHERE NOT EXISTS (
                    SELECT 1 FROM chat_message_vectors v WHERE v.message_id = m.id
                )
                ORDER BY m.created_at
                LIMIT :n
                """
            ),
            {"n": batch_size},
        )
        ids = [r[0] for r in result.fetchall()]
        if not ids:
            break
        for mid in ids:
            msg = (
                await db.execute(select(Message).where(Message.id == mid))
            ).scalar_one_or_none()
            if msg is None:
                continue
            chat = (
                await db.execute(select(Chat).where(Chat.id == msg.chat_id))
            ).scalar_one_or_none()
            if chat is None:
                continue
            await index_message(db, chat.user_id, msg, settings)
            indexed += 1
    return indexed