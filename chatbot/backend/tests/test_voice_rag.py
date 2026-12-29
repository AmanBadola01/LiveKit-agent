"""Voice RAG: worker-only rag-turn plans against the shared PDF per chat_id."""
import asyncio
from unittest.mock import patch

import fitz

from app.rag.prompts import NOT_FOUND


# Tiny in-memory PDF for upload-based RAG tests.
def make_pdf(pages: list[str]) -> bytes:
    doc = fitz.open()
    for text in pages:
        page = doc.new_page()
        page.insert_text((72, 72), text)
    return bytes(doc.tobytes())


# Upload a PDF and wait until ingest reports ready.
async def upload_ready(client, chat_id: str) -> None:
    resp = client.post(
        f"/api/chats/{chat_id}/documents",
        files={"file": ("policy.pdf", make_pdf(["Refunds take 30 days."]), "application/pdf")},
    )
    doc_id = resp.json()["id"]
    for _ in range(75):
        doc = client.get(f"/api/chats/{chat_id}/documents/{doc_id}").json()
        if doc["status"] in ("ready", "failed"):
            assert doc["status"] == "ready"
            return
        await asyncio.sleep(0.2)
    raise AssertionError("ingest did not finish")


def rag_post(client, chat_id: str, text: str, secret: str = "sekrit"):
    return client.post(
        "/api/voice/internal/rag-turn",
        json={"chat_id": chat_id, "user_id": "user-a", "text": text},
        headers={"X-Vocari-Voice-Secret": secret},
    )


# Doc question returns route rag with the chunk text as spoken hint.
async def test_rag_turn_grounds_from_shared_pdf(authed_client, rag_env, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    await upload_ready(authed_client, chat_id)

    async def fake_classify(*a, **k):
        return "doc"

    async def fake_retrieve(*a, **k):
        return [{"text": "Refunds take 30 days.", "pages": ["3"], "distance": 0.1}]

    with (
        patch("app.rag.router.classify", fake_classify),
        patch("app.rag.retrieve.retrieve_evidence", fake_retrieve),
    ):
        r = rag_post(authed_client, chat_id, "What is the refund period?")
    assert r.status_code == 200
    body = r.json()
    assert body["route"] == "rag"
    assert "Refunds take 30 days." in body["reply_hint"]
    assert "document" in body["speak_pages"]


# No ready doc means plain chat and no router call.
async def test_rag_turn_without_doc_is_plain_chat(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]

    async def boom(*a, **k):
        raise AssertionError("router must not run without a document")

    with patch("app.rag.router.classify", boom):
        r = rag_post(authed_client, chat_id, "Hello there")
    assert r.status_code == 200
    body = r.json()
    assert body["route"] == "chat"
    assert body["reply_hint"] == ""


# Doc question with zero evidence returns the shared not-found line.
async def test_rag_turn_without_evidence_is_not_found(authed_client, rag_env, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    await upload_ready(authed_client, chat_id)

    async def fake_classify(*a, **k):
        return "doc"

    async def fake_retrieve(*a, **k):
        return []

    with (
        patch("app.rag.router.classify", fake_classify),
        patch("app.rag.retrieve.retrieve_evidence", fake_retrieve),
    ):
        r = rag_post(authed_client, chat_id, "What is the refund period?")
    assert r.status_code == 200
    body = r.json()
    assert body["route"] == "not_found"
    assert body["reply_hint"] == NOT_FOUND


# Worker-only route rejects a wrong report secret.
def test_rag_turn_rejects_bad_secret(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    r = rag_post(authed_client, "nope", "Hi", secret="wrong")
    assert r.status_code == 403


# Worker-only route 404s when the chat belongs to nobody.
def test_rag_turn_404_unknown_chat(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    r = rag_post(authed_client, "does-not-exist", "Hi")
    assert r.status_code == 404


# Worker-only route 400s on an empty transcript.
def test_rag_turn_400_empty_text(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    r = rag_post(authed_client, chat_id, "   ")
    assert r.status_code == 400


# Both context responses advertise the ready PDF additively.
async def test_voice_context_reports_ready_document(authed_client, rag_env, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    await upload_ready(authed_client, chat_id)
    r = authed_client.get(f"/api/chats/{chat_id}/voice-context")
    assert r.status_code == 200
    body = r.json()
    assert body["has_rag"] is True
    assert body["document"]["filename"] == "policy.pdf"
    assert body["document"]["status"] == "ready"
    assert "messages" in body
    ri = authed_client.get(
        "/api/voice/internal/context",
        params={"chat_id": chat_id, "user_id": "user-a"},
        headers={"X-Vocari-Voice-Secret": "sekrit"},
    )
    assert ri.status_code == 200
    assert ri.json()["has_rag"] is True
    assert ri.json()["document"]["filename"] == "policy.pdf"


# Context without a PDF reports has_rag false and no document.
def test_voice_context_without_doc_has_no_rag(authed_client):
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    r = authed_client.get(f"/api/chats/{chat_id}/voice-context")
    assert r.status_code == 200
    assert r.json()["has_rag"] is False
    assert r.json()["document"] is None
