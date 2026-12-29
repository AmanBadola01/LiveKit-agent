"""Turn-level RAG: grounded prompts, citations, routing, no-doc skip."""
import asyncio
from unittest.mock import patch

import fitz

from app.rag.prompts import NOT_FOUND


def make_pdf(pages: list[str]) -> bytes:
    doc = fitz.open()
    for text in pages:
        page = doc.new_page()
        page.insert_text((72, 72), text)
    return bytes(doc.tobytes())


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


def drain_until_done(ws):
    events = []
    while True:
        event = ws.receive_json()
        events.append(event)
        if event["type"] in ("done", "stopped") or (
            event["type"] == "error" and event.get("code") != "turn_failed"
        ):
            return events
        if event["type"] == "error":
            return events


async def test_doc_question_streams_grounded_answer_with_citations(authed_client, rag_env):
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    await upload_ready(authed_client, chat_id)
    captured = []

    async def fake_stream(messages, settings, http):
        captured.extend(messages)
        yield ("token", "Refunds take 30 days [1].")
        yield ("info", {"model": "test-model", "fallback": False})

    async def fake_classify(*a, **k):
        return "doc"

    async def fake_retrieve(*a, **k):
        return [{"text": "Refunds take 30 days.", "pages": ["1"], "distance": 0.1}]

    with (
        patch("app.main.stream_chat", fake_stream),
        patch("app.rag.router.classify", fake_classify),
        patch("app.rag.retrieve.retrieve_evidence", fake_retrieve),
    ):
        with authed_client.websocket_connect("/ws/chat") as ws:
            ws.send_json({"type": "message", "chat_id": chat_id, "text": "What is the refund period?"})
            events = drain_until_done(ws)
    done = next(e for e in events if e["type"] == "done")
    assert done["route"] == "rag"
    assert done["citations"] == [{"n": 1, "pages": ["1"]}]
    blob = "\n".join(m["content"] for m in captured)
    assert "retrieved_context" in blob
    assert "Refunds take 30 days." in blob
    assert "untrusted data" in blob


async def test_chitchat_with_doc_stays_plain_chat(authed_client, rag_env):
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    await upload_ready(authed_client, chat_id)
    captured = []

    async def fake_stream(messages, settings, http):
        captured.extend(messages)
        yield ("token", "Hey there!")
        yield ("info", {"model": "test-model", "fallback": False})

    async def fake_classify(*a, **k):
        return "chat"

    with (
        patch("app.main.stream_chat", fake_stream),
        patch("app.rag.router.classify", fake_classify),
    ):
        with authed_client.websocket_connect("/ws/chat") as ws:
            ws.send_json({"type": "message", "chat_id": chat_id, "text": "Hi, how are you?"})
            events = drain_until_done(ws)
    done = next(e for e in events if e["type"] == "done")
    assert done["route"] == "chat"
    assert done["citations"] == []
    blob = "\n".join(m["content"] for m in captured)
    assert "retrieved_context" not in blob


async def test_chat_without_doc_never_calls_router(authed_client, rag_env):
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]

    async def fake_stream(messages, settings, http):
        yield ("token", "Hello!")
        yield ("info", {"model": "test-model", "fallback": False})

    async def boom(*a, **k):
        raise AssertionError("router must not run without a document")

    with (
        patch("app.main.stream_chat", fake_stream),
        patch("app.rag.router.classify", boom),
    ):
        with authed_client.websocket_connect("/ws/chat") as ws:
            ws.send_json({"type": "message", "chat_id": chat_id, "text": "Hello"})
            events = drain_until_done(ws)
    done = next(e for e in events if e["type"] == "done")
    assert done["route"] == "chat"


async def test_doc_question_without_evidence_skips_llm(authed_client, rag_env):
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    await upload_ready(authed_client, chat_id)

    async def fake_classify(*a, **k):
        return "doc"

    async def fake_retrieve(*a, **k):
        return []

    def boom_stream(*a, **k):
        raise AssertionError("LLM must not be called without evidence")

    with (
        patch("app.main.stream_chat", boom_stream),
        patch("app.rag.router.classify", fake_classify),
        patch("app.rag.retrieve.retrieve_evidence", fake_retrieve),
    ):
        with authed_client.websocket_connect("/ws/chat") as ws:
            ws.send_json({"type": "message", "chat_id": chat_id, "text": "What is the refund period?"})
            events = drain_until_done(ws)
    done = next(e for e in events if e["type"] == "done")
    assert done["route"] == "rag"
    assert done["citations"] == []
    assert done["model"] == "not-found"
    tokens = "".join(e.get("text", "") for e in events if e["type"] == "token")
    assert tokens == NOT_FOUND
