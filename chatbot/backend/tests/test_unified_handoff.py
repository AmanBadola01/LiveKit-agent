"""Unified text TTS + voice handoff HTTP contracts."""
from unittest.mock import AsyncMock, patch

from app.speech import text_for_speech


def test_chat_tts_requires_auth(client):
    r = client.post("/api/chat/tts", json={"sentence_id": "s1", "text": "Hi"})
    assert r.status_code == 401


def test_chat_tts_503_without_livekit(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "livekit_url", "")
    monkeypatch.setattr(settings, "livekit_api_key", "")
    monkeypatch.setattr(settings, "livekit_api_secret", "")
    r = authed_client.post("/api/chat/tts", json={"sentence_id": "s1", "text": "Hello there."})
    assert r.status_code == 503


def test_chat_tts_returns_wav_when_mocked(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "livekit_url", "wss://x")
    monkeypatch.setattr(settings, "livekit_api_key", "k")
    monkeypatch.setattr(settings, "livekit_api_secret", "s")
    monkeypatch.setattr(settings, "chat_tts_model", "cartesia/sonic-2")
    monkeypatch.setattr(settings, "chat_tts_voice", "")
    fake_wav = b"RIFF....WAVE"

    async def fake_synth(**_kwargs):
        return fake_wav, 24000

    with patch("app.chat_tts_routes.synthesize_wav", new=AsyncMock(side_effect=fake_synth)):
        r = authed_client.post(
            "/api/chat/tts", json={"sentence_id": "s1", "text": "Hello **world**."}
        )
    assert r.status_code == 200
    assert r.headers.get("content-type", "").startswith("audio/wav")
    assert r.content == fake_wav
    assert "s1" in r.headers.get("x-vocari-sentence-id", "")


def test_voice_context_requires_auth(client):
    r = client.get("/api/chats/nope/voice-context")
    assert r.status_code == 401


def test_voice_context_404_unknown_chat(authed_client):
    r = authed_client.get("/api/chats/does-not-exist/voice-context")
    assert r.status_code == 404


def test_voice_context_returns_messages(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    created = authed_client.post("/api/chats", json={"title": "voice handoff"})
    assert created.status_code == 201
    chat_id = created.json()["id"]
    authed_client.post(
        "/api/voice/turns",
        json={"chat_id": chat_id, "user_id": "user-a", "role": "user", "content": "Hi"},
        headers={"X-Vocari-Voice-Secret": "sekrit"},
    )
    r = authed_client.get(f"/api/chats/{chat_id}/voice-context")
    assert r.status_code == 200
    body = r.json()
    assert body["chat_id"] == chat_id
    assert any(m["content"] == "Hi" for m in body["messages"])


def test_internal_context_rejects_bad_secret(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    r = authed_client.get(
        "/api/voice/internal/context",
        params={"chat_id": "x", "user_id": "user-a"},
        headers={"X-Vocari-Voice-Secret": "wrong"},
    )
    assert r.status_code == 403


def test_chat_voice_message_persists(authed_client):
    created = authed_client.post("/api/chats", json={"title": "browser voice"})
    assert created.status_code == 201
    chat_id = created.json()["id"]
    r = authed_client.post(
        f"/api/chats/{chat_id}/voice-message",
        json={"role": "user", "content": "From the mic."},
    )
    assert r.status_code == 200
    detail = authed_client.get(f"/api/chats/{chat_id}")
    assert any(m["content"] == "From the mic." and m["model"] == "voice" for m in detail.json()["messages"])


def test_voice_turn_persists_with_secret(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    created = authed_client.post("/api/chats", json={})
    chat_id = created.json()["id"]
    r = authed_client.post(
        "/api/voice/turns",
        json={
            "chat_id": chat_id,
            "user_id": "user-a",
            "role": "assistant",
            "content": "Spoken line.",
        },
        headers={"X-Vocari-Voice-Secret": "sekrit"},
    )
    assert r.status_code == 200
    detail = authed_client.get(f"/api/chats/{chat_id}")
    assert any(m["content"] == "Spoken line." and m["model"] == "voice" for m in detail.json()["messages"])


def test_voice_token_rejects_foreign_chat_id(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "livekit_url", "wss://x")
    monkeypatch.setattr(settings, "livekit_api_key", "k")
    monkeypatch.setattr(settings, "livekit_api_secret", "s")
    r = authed_client.post("/api/voice/token", json={"chat_id": "not-mine"})
    assert r.status_code == 404


def test_speech_strips_for_tts():
    assert "http" not in text_for_speech("See https://x.com for **help**.")
# Repeat voice turn dedupes to one stored message (model voice).
def test_voice_turn_dedupes_repeat(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    created = authed_client.post("/api/chats", json={})
    chat_id = created.json()["id"]
    payload = {"chat_id": chat_id, "user_id": "user-a", "role": "user", "content": "Hello again."}
    headers = {"X-Vocari-Voice-Secret": "sekrit"}
    r1 = authed_client.post("/api/voice/turns", json=payload, headers=headers)
    assert r1.status_code == 200
    assert r1.json().get("deduped") is not True
    r2 = authed_client.post("/api/voice/turns", json=payload, headers=headers)
    assert r2.status_code == 200
    assert r2.json().get("deduped") is True
    detail = authed_client.get(f"/api/chats/{chat_id}")
    matches = [m for m in detail.json()["messages"] if m["content"] == "Hello again."]
    assert len(matches) == 1
    assert matches[0]["model"] == "voice"


# Dispatch with a foreign chat_id 404s before contacting LiveKit.
def test_voice_dispatch_rejects_foreign_chat_id(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "livekit_url", "wss://x")
    monkeypatch.setattr(settings, "livekit_api_key", "k")
    monkeypatch.setattr(settings, "livekit_api_secret", "s")
    token = authed_client.post("/api/voice/token")
    assert token.status_code == 200
    room = token.json()["room"]
    r = authed_client.post("/api/voice/dispatch", json={"room": room, "chat_id": "not-mine"})
    assert r.status_code == 404
# Voice turns land only in their own chat; token without chat_id writes nothing.
def test_voice_turns_stay_in_their_own_chat(authed_client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "voice_report_secret", "sekrit")
    monkeypatch.setattr(settings, "livekit_url", "wss://x")
    monkeypatch.setattr(settings, "livekit_api_key", "k")
    monkeypatch.setattr(settings, "livekit_api_secret", "s")
    con1 = authed_client.post("/api/chats", json={"title": "con1"}).json()["id"]
    con2 = authed_client.post("/api/chats", json={"title": "con2"}).json()["id"]
    before = authed_client.get("/api/chats").json()
    tok = authed_client.post("/api/voice/token")
    assert tok.status_code == 200
    assert tok.json().get("chat_id") is None
    after = authed_client.get("/api/chats").json()
    assert [c["id"] for c in before] == [c["id"] for c in after]
    headers = {"X-Vocari-Voice-Secret": "sekrit"}
    r = authed_client.post(
        "/api/voice/turns",
        json={"chat_id": con2, "user_id": "user-a", "role": "user", "content": "Con2 voice line."},
        headers=headers,
    )
    assert r.status_code == 200
    d1 = authed_client.get(f"/api/chats/{con1}").json()
    d2 = authed_client.get(f"/api/chats/{con2}").json()
    assert d1["messages"] == []
    assert len(d2["messages"]) == 1
    assert d2["messages"][0]["content"] == "Con2 voice line."
    assert d2["messages"][0]["model"] == "voice"
