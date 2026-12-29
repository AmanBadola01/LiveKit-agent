"""Long-term user memory: explicit saves, auto extraction, prompt injection."""
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from app import memories
from app.config import settings

from .conftest import SECRET_A


def _row(fact):
    return SimpleNamespace(fact=fact)


@pytest.mark.parametrize(("text", "expected"), [
    ("remember that my dog is called Rex", "my dog is called Rex"),
    ("Remember: I like short answers", "I like short answers"),
    ("please remember to call mom on Sundays", "call mom on Sundays"),
    ("Please remember this - my wifi is called HomeNet", "my wifi is called HomeNet"),
    ("don't forget that the meeting moved to Friday", "the meeting moved to Friday"),
    ("Do not forget to water the plants", "water the plants"),
    ("remember", None),
    ("remember me", None),
    ("do you remember my name?", None),
    ("do you remember my name", None),
    ("remember when we first talked", None),
    ("I remember my first bike", None),
    ("", None),
    ("   ", None),
])
def test_extract_explicit(text, expected):
    assert memories.extract_explicit(text) == expected


def test_format_empty_is_empty():
    assert memories.format_memories_for_prompt([]) == ""
    assert memories.format_memories_for_prompt([_row("  ")]) == ""


def test_format_newest_first_within_budget():
    out = memories.format_memories_for_prompt([_row("old fact"), _row("new fact")], max_chars=200)
    assert out.startswith("Things you remember about this user:")
    assert out.index("new fact") < out.index("old fact")


def test_format_drops_oldest_over_budget():
    out = memories.format_memories_for_prompt([_row("old fact"), _row("new fact")], max_chars=20)
    assert "new fact" in out and "old fact" not in out


def test_memories_need_login(client):
    assert client.get("/api/memories").status_code == 401
    assert client.post("/api/memories", json={"fact": "x"}).status_code == 401
    assert client.delete("/api/memories/abc").status_code == 401
    assert client.delete("/api/memories").status_code == 401


def test_memory_roundtrip_and_dedup(authed_client):
    r = authed_client.post("/api/memories", json={"fact": "  my dog is Rex  "})
    assert r.status_code == 201
    first = r.json()
    assert first["fact"] == "my dog is Rex"
    assert first["source"] == "explicit"
    again = authed_client.post("/api/memories", json={"fact": "MY DOG IS REX"})
    assert again.status_code == 201
    assert again.json()["id"] == first["id"]
    rows = authed_client.get("/api/memories").json()
    assert [m["fact"] for m in rows] == ["my dog is Rex"]
    assert authed_client.delete(f"/api/memories/{first['id']}").status_code == 204
    assert authed_client.get("/api/memories").json() == []


def test_memory_post_rejects_empty(authed_client):
    assert authed_client.post("/api/memories", json={"fact": "   "}).status_code == 400


def test_memory_delete_unknown_is_404(authed_client):
    assert authed_client.delete("/api/memories/does-not-exist").status_code == 404


def test_memories_isolated_per_user(authed_client, make_user_client):
    mem_id = authed_client.post("/api/memories", json={"fact": "user A fact"}).json()["id"]
    other = make_user_client("secret-C", "user-c", "c@test.dev")
    assert other.get("/api/memories").json() == []
    assert other.delete(f"/api/memories/{mem_id}").status_code == 404


def test_memories_clear_all(authed_client):
    authed_client.post("/api/memories", json={"fact": "one"})
    authed_client.post("/api/memories", json={"fact": "two"})
    r = authed_client.delete("/api/memories")
    assert r.status_code == 200
    assert r.json() == {"deleted": 2}
    assert authed_client.get("/api/memories").json() == []


async def test_add_memory_evicts_oldest_auto_first(client):
    from app.db import chat_session

    async with chat_session() as db:
        await memories.add_memory(db, "user-a", "explicit one", max_facts=2)
        await memories.add_memory(db, "user-a", "auto one", source="auto", max_facts=2)
        await memories.add_memory(db, "user-a", "explicit two", max_facts=2)
        rows = await memories.list_memories(db, "user-a")
    assert [r.fact for r in rows] == ["explicit one", "explicit two"]


async def test_add_memory_evicts_oldest_when_all_explicit(client):
    from app.db import chat_session

    async with chat_session() as db:
        await memories.add_memory(db, "user-a", "first", max_facts=10)
        await memories.add_memory(db, "user-a", "second", max_facts=10)
        rows = await memories.list_memories(db, "user-a")
        # Pin the order: rapid inserts can share a timestamp.
        rows[0].created_at = datetime(2026, 1, 1)
        rows[1].created_at = datetime(2026, 1, 2)
        await db.commit()
        await memories.add_memory(db, "user-a", "third", max_facts=2)
        rows = await memories.list_memories(db, "user-a")
    assert [r.fact for r in rows] == ["second", "third"]


async def test_build_messages_includes_memories(client):
    from app import chats
    from app.db import chat_session
    from app.memory import build_messages

    async with chat_session() as db:
        chat = await chats.create_chat(db, "user-a", "hello")
        await memories.add_memory(db, "user-a", "likes tea")
        with_memory = await build_messages(db, chat.id, "hi", settings, user_id="user-a")
        without = await build_messages(db, chat.id, "hi", settings)
    assert "likes tea" in with_memory[0]["content"]
    assert "Things you remember" not in without[0]["content"]


def test_chat_remember_saves_and_announces(client, fake_llm):
    with client.websocket_connect(f"/ws/chat?session={SECRET_A}") as ws:
        ws.send_json({"type": "message", "text": "remember that I like tea"})
        events = [ws.receive_json() for _ in range(6)]
    kinds = [e["type"] for e in events]
    assert kinds == ["typing", "remembered", "token", "token", "sentence", "done"]
    assert events[1]["fact"] == "I like tea"


def test_voice_turn_saves_explicit_memory(authed_client, monkeypatch):
    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    r = authed_client.post(
        "/api/voice/turns",
        json={"chat_id": chat_id, "user_id": "user-a", "role": "user",
              "content": "remember that I prefer morning calls"},
        headers={"X-Vocari-Voice-Secret": "sekrit"},
    )
    assert r.status_code == 200
    rows = authed_client.get("/api/memories").json()
    assert [m["fact"] for m in rows] == ["I prefer morning calls"]


def test_voice_context_includes_memories(authed_client, monkeypatch):
    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    chat_id = authed_client.post("/api/chats", json={}).json()["id"]
    authed_client.post("/api/memories", json={"fact": "likes tea"})
    r = authed_client.get(f"/api/chats/{chat_id}/voice-context")
    assert r.status_code == 200
    assert [m["fact"] for m in r.json()["memories"]] == ["likes tea"]
    ri = authed_client.get(
        "/api/voice/internal/context",
        params={"chat_id": chat_id, "user_id": "user-a"},
        headers={"X-Vocari-Voice-Secret": "sekrit"},
    )
    assert [m["fact"] for m in ri.json()["memories"]] == ["likes tea"]


async def test_extract_facts_parses_lines():
    async def fake_gemini(prompt, *_a, **_k):
        assert "my dog" in prompt
        return "- my dog is Rex\nnone\n\n* likes tea"

    with patch("app.memories.generate_gemini_text", fake_gemini):
        facts = await memories.extract_facts_from_text("my dog is ...", settings, None)
    assert facts == ["my dog is Rex", "likes tea"]


async def test_extract_facts_empty_without_text():
    assert await memories.extract_facts_from_text("   ", settings, None) == []


async def test_maybe_extract_skips_small_chats(client):
    from app import chats
    from app.db import chat_session

    async with chat_session() as db:
        chat = await chats.create_chat(db, "user-a", "t")
        await chats.add_message(db, chat.id, "user", "remember nothing")
    called = []

    async def boom(*a, **k):
        called.append(True)
        raise AssertionError("must not run")

    with patch("app.memories.extract_facts_from_text", boom):
        await memories.maybe_extract_memories(chat_session, chat.id, "user-a", settings, None)
    assert called == []
    async with chat_session() as db:
        assert await memories.list_memories(db, "user-a") == []


async def test_memories_for_prompt_uses_all_on_sqlite(client):
    from app.db import chat_session

    async with chat_session() as db:
        for i in range(8):
            await memories.add_memory(db, "user-a", f"fact {i}", source="auto")
        rows = await memories.memories_for_prompt(db, "user-a", "tea preference", settings)
    assert len(rows) == 8


async def test_memories_for_prompt_semantic_merge(client, monkeypatch):
    from app.db import chat_session

    a = SimpleNamespace(
        id="a", user_id="u", fact="likes tea", source="auto",
        created_at=datetime(2026, 1, 1), updated_at=datetime(2026, 1, 1),
    )
    b = SimpleNamespace(
        id="b", user_id="u", fact="runs marathons", source="auto",
        created_at=datetime(2026, 1, 2), updated_at=datetime(2026, 1, 2),
    )
    explicit = SimpleNamespace(
        id="e", user_id="u", fact="wifi is HomeNet", source="explicit",
        created_at=datetime(2026, 1, 3), updated_at=datetime(2026, 1, 3),
    )

    async def fake_list(db, user_id):
        return [a, b, explicit]

    async def fake_enabled(db):
        return True

    async def fake_search(db, user_id, query_text, *, top_k, max_distance, settings):
        assert query_text == "how do you brew tea"
        return [a]

    monkeypatch.setattr(settings, "memory_semantic_min_facts", 2)
    monkeypatch.setattr(memories, "list_memories", fake_list)
    monkeypatch.setattr("app.memory_vector.search_enabled", fake_enabled)
    monkeypatch.setattr("app.memory_vector.search_similar", fake_search)

    async with chat_session() as db:
        picked = await memories.memories_for_prompt(db, "u", "how do you brew tea", settings)
    facts = [r.fact for r in picked]
    assert facts == ["wifi is HomeNet", "likes tea"]


async def test_maybe_extract_saves_facts(client):
    from app import chats
    from app.db import chat_session

    async with chat_session() as db:
        chat = await chats.create_chat(db, "user-a", "t")
        for i in range(20):
            await chats.add_message(
                db, chat.id, "user" if i % 2 == 0 else "assistant", f"line {i} about tea"
            )

    async def fake_extract(*a, **k):
        return ["likes tea"]

    with patch("app.memories.extract_facts_from_text", fake_extract):
        await memories.maybe_extract_memories(chat_session, chat.id, "user-a", settings, None)
    async with chat_session() as db:
        rows = await memories.list_memories(db, "user-a")
    assert [(r.fact, r.source) for r in rows] == [("likes tea", "auto")]
