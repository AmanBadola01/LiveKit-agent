"""Chat message vector indexing (SQLite stores rows; search needs Postgres)."""
import pytest
from sqlalchemy import func, select

from app import chats, message_vectors
from app.config import settings
from app.db import chat_session, init_chatbot_db, init_engines
from app.models import ChatMessageVector


def test_format_recall_truncates():
    hits = [{"chat_id": "abc12345", "role": "user", "content": "x" * 500}]
    out = message_vectors.format_recall_for_prompt(hits, max_chars=80)
    assert "Relevant from your past" in out
    assert len(out) <= 85


def test_debug_routes_off_by_default(authed_client):
    assert authed_client.get("/api/debug/chat-vectors/stats").status_code == 404


@pytest.mark.asyncio
async def test_index_message_on_add(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "chatbot_database_url", f"sqlite+aiosqlite:///{tmp_path}/c.db")
    monkeypatch.setattr(settings, "login_database_url", f"sqlite+aiosqlite:///{tmp_path}/l.db")
    monkeypatch.setattr(settings, "chat_vectors_enabled", True)

    def _fake(texts, _s):
        return [[0.0] * 384 for _ in texts]

    monkeypatch.setattr("app.rag.embeddings.embed_texts", _fake)

    async def _no_search(_db):
        return False

    monkeypatch.setattr("app.chat_message_vector.search_enabled", _no_search)

    init_engines(settings.chatbot_database_url, settings.login_database_url)
    await init_chatbot_db()
    async with chat_session() as db:
        chat = await chats.create_chat(db, "user-a", "vec-chat")
        await chats.add_message(db, chat.id, "user", "I live in Berlin")
        q = select(func.count()).select_from(ChatMessageVector).where(
            ChatMessageVector.chat_id == chat.id
        )
        assert (await db.execute(q)).scalar() == 1