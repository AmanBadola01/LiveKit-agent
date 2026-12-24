"""Streaming event order, persistence, and Groq->Gemini fallback."""
from app.config import settings
from app.llm import LLMFullyDown, LLMError, stream_chat

from .conftest import H_A, SECRET_A


def test_event_order_and_persistence(client, fake_llm):
    with client.websocket_connect(f"/ws/chat?session={SECRET_A}") as ws:
        ws.send_json({"type": "message", "text": "hello"})
        events = [ws.receive_json() for _ in range(5)]
    kinds = [e["type"] for e in events]
    assert kinds == ["typing", "token", "token", "sentence", "done"]
    assert events[1]["text"] == "Hello " and events[2]["text"] == "world."
    assert events[3]["id"] == "s1" and events[3]["text"] == "Hello world."
    done = events[4]
    assert done["model"] == "fake-test" and done["fallback"] is False
    assert done["first_token_ms"] is not None and done["total_ms"] is not None

    detail = client.get(f"/api/chats/{done['chat_id']}", headers=H_A).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][1]["content"] == "Hello world."
    assert detail["messages"][1]["model"] == "fake-test"


async def test_groq_failure_falls_back_to_gemini(monkeypatch):
    async def boom(*args, **kwargs):
        raise LLMError("groq down")
        yield

    async def gemini_ok(*args, **kwargs):
        yield "G"

    monkeypatch.setattr("app.llm.stream_groq", boom)
    monkeypatch.setattr("app.llm.stream_gemini", gemini_ok)
    events = [e async for e in stream_chat([], settings, None)]
    assert ("token", "G") in events
    assert ("info", {"model": settings.gemini_model, "fallback": True}) in events


async def test_both_providers_down_raises(monkeypatch):
    async def boom(*args, **kwargs):
        raise LLMError("down")
        yield

    monkeypatch.setattr("app.llm.stream_groq", boom)
    monkeypatch.setattr("app.llm.stream_gemini", boom)
    try:
        [e async for e in stream_chat([], settings, None)]
        raise AssertionError("expected LLMFullyDown")
    except LLMFullyDown as e:
        assert "Groq failed" in str(e)
