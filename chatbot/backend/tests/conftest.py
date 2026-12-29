"""Shared fixtures: temp chatbot/login DBs, two users with valid login
sessions, expired/revoked sessions for negative tests, plus fakes."""
import asyncio
import hashlib
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

import app.db as db_module
from app.auth import hash_secret
from app.config import settings
from app.db import dispose_engines
from app.models import Base, LoginBase, LoginSession, LoginUser, utcnow_naive

SECRET_A = "test-secret-A"
SECRET_B = "test-secret-B"
H_A = {"Authorization": f"Bearer {SECRET_A}"}
H_B = {"Authorization": f"Bearer {SECRET_B}"}


async def fake_stream(messages, settings, http):
    yield ("token", "Hello ")
    yield ("token", "world.")
    yield ("info", {"model": "fake-test", "fallback": False})


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "chatbot_database_url", f"sqlite+aiosqlite:///{tmp_path}/chat.db")
    monkeypatch.setattr(settings, "login_database_url", f"sqlite+aiosqlite:///{tmp_path}/login.db")
    monkeypatch.setattr(settings, "turn_log_dir", str(tmp_path / "logs"))

    # Drop engines from any earlier test; the app lifespan opens fresh ones.
    db_module._chat_engine = None
    db_module._chat_factory = None
    db_module._login_engine = None
    db_module._login_factory = None

    sync_chat = create_engine(f"sqlite:///{tmp_path}/chat.db")
    sync_login = create_engine(f"sqlite:///{tmp_path}/login.db")
    Base.metadata.create_all(sync_chat)
    LoginBase.metadata.create_all(sync_login)

    now = utcnow_naive()
    with Session(sync_login) as s:
        s.add(LoginUser(id="user-a", email="a@test.dev", name="A", email_verified_at=now))
        s.add(LoginUser(id="user-b", email="b@test.dev", name="B", email_verified_at=now))
        s.add(LoginSession(user_id="user-a", refresh_hash=hash_secret(SECRET_A),
                           expires_at=now + timedelta(days=1)))
        s.add(LoginSession(user_id="user-b", refresh_hash=hash_secret(SECRET_B),
                           expires_at=now + timedelta(days=1)))
        s.add(LoginSession(user_id="user-a", refresh_hash=hash_secret("expired-secret"),
                           expires_at=now - timedelta(days=1)))
        s.add(LoginSession(user_id="user-a", refresh_hash=hash_secret("revoked-secret"),
                           expires_at=now + timedelta(days=1), revoked_at=now))
        s.commit()

    from app.main import app

    # Bare client on purpose: auth tests assert 401 with no credentials.
    # Flows that need a signed-in user take authed_client instead.
    with TestClient(app) as test_client:
        yield test_client
    asyncio.run(dispose_engines())


@pytest.fixture()
def authed_client(client):
    client.cookies.set("session", SECRET_A)
    return client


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


@pytest.fixture()
def rag_env(tmp_path, monkeypatch):
    """Isolated vector dir + deterministic fake embeddings (no download)."""
    from app.rag import embeddings, store

    monkeypatch.setattr(settings, "vector_dir", str(tmp_path / "vectors"))

    def fake_embed(texts, _settings):
        vectors = []
        for t in texts:
            digest = hashlib.md5(t.encode()).digest()
            vectors.append([b / 255.0 for b in digest[:8]])
        return vectors

    monkeypatch.setattr(embeddings, "embed_texts", fake_embed)
    yield settings
    store.reset_client()


@pytest.fixture()
def make_user_client(client):
    def _make(secret: str, user_id: str, email: str):
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session

        login_url = settings.login_database_url.replace("sqlite+aiosqlite:///", "sqlite:///")
        engine = create_engine(login_url)
        with Session(engine) as s:
            if s.get(LoginUser, user_id) is None:
                s.add(LoginUser(id=user_id, email=email, name=user_id))
            s.add(
                LoginSession(
                    id=f"sess-{user_id}",
                    user_id=user_id,
                    refresh_hash=hash_secret(secret),
                    expires_at=utcnow_naive() + timedelta(days=1),
                )
            )
            s.commit()
        client.cookies.set("session", secret)
        return client

    return _make
