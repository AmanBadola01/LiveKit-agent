"""Test rig: scratch SQLite DBs (chatbot + login mirror), two users with
valid login sessions, plus expired/revoked sessions for negative tests."""
import asyncio
import hashlib
import sys
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings  # noqa: E402
from app.db import (  # noqa: E402
    dispose_engines,
    init_chatbot_db,
    init_engines,
    init_login_mirror_db,
    login_session,
)
from app.models import LoginSession, LoginUser, utcnow_naive  # noqa: E402

SECRET_A = "test-secret-A"
SECRET_B = "test-secret-B"
H_A = {"Authorization": f"Bearer {SECRET_A}"}
H_B = {"Authorization": f"Bearer {SECRET_B}"}


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


async def fake_stream(messages, settings, http):
    yield ("token", "Hello ")
    yield ("token", "world.")
    yield ("info", {"model": "fake-test", "fallback": False})


@pytest.fixture()
def urls(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "chatbot_database_url", f"sqlite+aiosqlite:///{tmp_path}/chat.db")
    monkeypatch.setattr(settings, "login_database_url", f"sqlite+aiosqlite:///{tmp_path}/login.db")
    monkeypatch.setattr(settings, "turn_log_dir", str(tmp_path / "logs"))
    return settings.chatbot_database_url, settings.login_database_url


@pytest.fixture()
def client(urls):
    chat_url, login_url = urls
    init_engines(chat_url, login_url)

    async def seed():
        await init_chatbot_db()
        await init_login_mirror_db()
        async with login_session() as db:
            db.add(LoginUser(id="user-a", email="a@test.dev", name="A",
                             email_verified_at=utcnow_naive()))
            db.add(LoginUser(id="user-b", email="b@test.dev", name="B",
                             email_verified_at=utcnow_naive()))
            db.add(LoginSession(user_id="user-a", refresh_hash=_hash(SECRET_A),
                                expires_at=utcnow_naive() + timedelta(days=1)))
            db.add(LoginSession(user_id="user-b", refresh_hash=_hash(SECRET_B),
                                expires_at=utcnow_naive() + timedelta(days=1)))
            db.add(LoginSession(user_id="user-a", refresh_hash=_hash("expired-secret"),
                                expires_at=utcnow_naive() - timedelta(days=1)))
            db.add(LoginSession(user_id="user-a", refresh_hash=_hash("revoked-secret"),
                                expires_at=utcnow_naive() + timedelta(days=1),
                                revoked_at=utcnow_naive()))
            await db.commit()

    asyncio.run(seed())
    asyncio.run(dispose_engines())  # app lifespan opens its own engines next

    from app.main import app

    with TestClient(app) as c:
        yield c
    asyncio.run(dispose_engines())


@pytest.fixture()
def fake_llm(monkeypatch):
    monkeypatch.setattr("app.main.stream_chat", fake_stream)


def read_until_done(ws):
    while True:
        m = ws.receive_json()
        if m["type"] == "done":
            return m
        if m["type"] == "error":
            raise AssertionError(f"unexpected error event: {m}")
