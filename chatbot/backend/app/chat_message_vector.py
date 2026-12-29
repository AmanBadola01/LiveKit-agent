"""pgvector storage for per-message chat chunks (user-wide semantic search).

Embeddings live in Postgres only; the ORM model holds text + metadata.
SQLite tests persist rows without vectors; search is disabled there.
"""
from __future__ import annotations

import logging

from sqlalchemy import inspect as sa_inspect
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from .memory_vector import EMBEDDING_DIM, _vec_literal

log = logging.getLogger(__name__)

_state: bool | None = None


def _dialect_name(sync_conn) -> str:
    return sync_conn.dialect.name


def ensure_chat_message_pgvector_schema(sync_conn) -> None:
    """Extension + embedding column + ANN index on chat_message_vectors."""
    global _state
    if _dialect_name(sync_conn) != "postgresql":
        _state = False
        return
    try:
        sync_conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        tables = sa_inspect(sync_conn).get_table_names()
        if "chat_message_vectors" not in tables:
            _state = False
            return
        cols = {c["name"] for c in sa_inspect(sync_conn).get_columns("chat_message_vectors")}
        if "embedding" not in cols:
            sync_conn.execute(
                text(
                    f"ALTER TABLE chat_message_vectors "
                    f"ADD COLUMN embedding vector({EMBEDDING_DIM})"
                )
            )
        sync_conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chat_message_vectors_embedding_hnsw "
                "ON chat_message_vectors USING hnsw (embedding vector_cosine_ops)"
            )
        )
        sync_conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chat_message_vectors_chat_seq "
                "ON chat_message_vectors (chat_id, seq)"
            )
        )
        sync_conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_chat_message_vectors_user "
                "ON chat_message_vectors (user_id)"
            )
        )
        _state = True
    except Exception as exc:
        log.warning("pgvector chat message schema unavailable: %s", exc)
        _state = False


async def search_enabled(db: AsyncSession) -> bool:
    global _state
    if _state is False:
        return False
    if _state is True:
        return True
    bind = db.get_bind()
    if bind is None or bind.dialect.name != "postgresql":
        _state = False
        return False
    try:
        await db.execute(text("SELECT NULL::vector"))
        await db.execute(text("SELECT embedding FROM chat_message_vectors LIMIT 0"))
        _state = True
    except Exception:
        _state = False
    return _state


async def set_embedding(db: AsyncSession, row_id: str, vector: list[float]) -> None:
    if not vector or len(vector) != EMBEDDING_DIM:
        return
    if not await search_enabled(db):
        return
    await db.execute(
        text("UPDATE chat_message_vectors SET embedding = :vec::vector WHERE id = :id"),
        {"vec": _vec_literal(vector), "id": row_id},
    )


async def search_similar_chunks(
    db: AsyncSession,
    user_id: str,
    query_text: str,
    *,
    top_k: int,
    max_distance: float,
    settings,
    exclude_message_id: str | None = None,
) -> list[dict]:
    """User-wide semantic search over stored message chunks."""
    if not await search_enabled(db):
        return []
    text_q = (query_text or "").strip()
    if not text_q:
        return []
    from .rag.embeddings import embed_texts

    qvec = embed_texts([text_q], settings)[0]
    if len(qvec) != EMBEDDING_DIM:
        return []
    sql = """
        SELECT id, user_id, chat_id, message_id, seq, chunk_index, role, content,
               created_at, (embedding <=> :qv::vector) AS distance
        FROM chat_message_vectors
        WHERE user_id = :uid AND embedding IS NOT NULL
    """
    params: dict = {"qv": _vec_literal(qvec), "uid": user_id, "lim": max(top_k * 4, top_k)}
    if exclude_message_id:
        sql += " AND message_id <> :ex"
        params["ex"] = exclude_message_id
    sql += " ORDER BY embedding <=> :qv::vector LIMIT :lim"
    result = await db.execute(text(sql), params)
    out: list[dict] = []
    for m in result.mappings():
        if float(m["distance"]) > max_distance:
            continue
        out.append(dict(m))
        if len(out) >= top_k:
            break
    return out