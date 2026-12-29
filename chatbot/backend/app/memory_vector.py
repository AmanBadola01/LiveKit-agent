"""Postgres pgvector helpers for per-user memory semantic search.

SQLite (tests) and Postgres without the extension disable search gracefully;
facts still persist as plain text via user_memories.
"""
from __future__ import annotations

import logging

from sqlalchemy import inspect as sa_inspect
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from .models import UserMemory

log = logging.getLogger(__name__)

EMBEDDING_DIM = 384

# None = unchecked, True = pgvector usable, False = disabled for this process.
_state: bool | None = None


def _vec_literal(values: list[float]) -> str:
    return "[" + ",".join(str(float(x)) for x in values) + "]"


def _dialect_name(sync_conn) -> str:
    return sync_conn.dialect.name


def ensure_pgvector_schema(sync_conn) -> None:
    """Run once at startup on Postgres: extension, column, ANN index."""
    global _state
    if _dialect_name(sync_conn) != "postgresql":
        _state = False
        return
    try:
        sync_conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
        tables = sa_inspect(sync_conn).get_table_names()
        if "user_memories" not in tables:
            _state = False
            return
        cols = {c["name"] for c in sa_inspect(sync_conn).get_columns("user_memories")}
        if "embedding" not in cols:
            sync_conn.execute(
                text(
                    f"ALTER TABLE user_memories "
                    f"ADD COLUMN embedding vector({EMBEDDING_DIM})"
                )
            )
        sync_conn.execute(
            text(
                "CREATE INDEX IF NOT EXISTS ix_user_memories_embedding_hnsw "
                "ON user_memories USING hnsw (embedding vector_cosine_ops)"
            )
        )
        _state = True
    except Exception as exc:
        log.warning("pgvector memory schema unavailable: %s", exc)
        _state = False


async def search_enabled(db: AsyncSession) -> bool:
    """True when this session can run vector distance queries."""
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
        _state = True
    except Exception:
        _state = False
    return _state


async def set_embedding(db: AsyncSession, memory_id: str, vector: list[float]) -> None:
    if not vector or len(vector) != EMBEDDING_DIM:
        return
    if not await search_enabled(db):
        return
    await db.execute(
        text("UPDATE user_memories SET embedding = :vec::vector WHERE id = :id"),
        {"vec": _vec_literal(vector), "id": memory_id},
    )


async def embed_and_store(db: AsyncSession, row: UserMemory, settings) -> None:
    """Compute BGE embedding for one fact and persist on the row."""
    if not row or not (row.fact or "").strip():
        return
    if not await search_enabled(db):
        return
    try:
        from .rag.embeddings import embed_texts

        vec = embed_texts([row.fact.strip()], settings)[0]
        await set_embedding(db, row.id, vec)
    except Exception as exc:
        log.warning("Memory embedding failed for %s: %s", row.id, exc)


async def search_similar(
    db: AsyncSession,
    user_id: str,
    query_text: str,
    *,
    top_k: int,
    max_distance: float,
    settings,
) -> list[UserMemory]:
    """Return up to top_k facts ordered by cosine distance (lower is better)."""
    if not await search_enabled(db):
        return []
    text_q = (query_text or "").strip()
    if not text_q:
        return []
    from .rag.embeddings import embed_texts

    qvec = embed_texts([text_q], settings)[0]
    if len(qvec) != EMBEDDING_DIM:
        return []
    result = await db.execute(
        text(
            """
            SELECT id, user_id, fact, source, created_at, updated_at,
                   (embedding <=> :qv::vector) AS distance
            FROM user_memories
            WHERE user_id = :uid AND embedding IS NOT NULL
            ORDER BY embedding <=> :qv::vector
            LIMIT :lim
            """
        ),
        {
            "qv": _vec_literal(qvec),
            "uid": user_id,
            "lim": max(top_k * 3, top_k),
        },
    )
    rows: list[UserMemory] = []
    for m in result.mappings():
        if float(m["distance"]) > max_distance:
            continue
        rows.append(
            UserMemory(
                id=m["id"],
                user_id=m["user_id"],
                fact=m["fact"],
                source=m["source"],
                created_at=m["created_at"],
                updated_at=m["updated_at"],
            )
        )
        if len(rows) >= top_k:
            break
    return rows


async def count_missing_embeddings(db: AsyncSession) -> int:
    if not await search_enabled(db):
        return 0
    q = await db.execute(
        text(
            "SELECT COUNT(*) FROM user_memories "
            "WHERE embedding IS NULL AND fact IS NOT NULL AND fact <> ''"
        )
    )
    return int(q.scalar() or 0)


async def backfill_missing_embeddings(db: AsyncSession, settings, *, batch_size: int = 32) -> int:
    """Embed rows that pre-date pgvector. Returns how many were updated."""
    if not await search_enabled(db):
        return 0
    total = 0
    while True:
        result = await db.execute(
            text(
                "SELECT id, fact FROM user_memories "
                "WHERE embedding IS NULL AND fact IS NOT NULL AND fact <> '' "
                "ORDER BY created_at LIMIT :n"
            ),
            {"n": batch_size},
        )
        pending = list(result.mappings())
        if not pending:
            break
        from .rag.embeddings import embed_texts

        facts = [str(r["fact"]).strip() for r in pending]
        vecs = embed_texts(facts, settings)
        for row, vec in zip(pending, vecs):
            await set_embedding(db, row["id"], vec)
            total += 1
        await db.commit()
    return total