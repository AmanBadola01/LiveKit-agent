"""Per-user rate limit trips over WS with a retry hint."""
from datetime import datetime, timedelta, timezone

from app.config import settings
from app.models import as_naive_utc, utcnow_naive

from .conftest import SECRET_A, read_until_done


def test_aware_datetimes_coerced_for_compare():
    aware = datetime.now(timezone.utc) + timedelta(minutes=1)
    coerced = as_naive_utc(aware)
    assert coerced.tzinfo is None
    assert coerced > utcnow_naive()  # would raise TypeError without coercion
    assert as_naive_utc(utcnow_naive()).tzinfo is None


def test_third_message_in_a_minute_is_rejected(client, fake_llm, monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_per_min", 2)
    with client.websocket_connect(f"/ws/chat?session={SECRET_A}") as ws:
        for _ in range(2):
            ws.send_json({"type": "message", "text": "hi"})
            read_until_done(ws)
        ws.send_json({"type": "message", "text": "one too many"})
        err = ws.receive_json()
        assert err["type"] == "error" and err["code"] == "rate_limited"
        assert err["retry_after_s"] >= 1
