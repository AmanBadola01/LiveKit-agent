"""Session isolation: one account can never touch another's chats."""
import pytest
from fastapi import WebSocketDisconnect

from .conftest import H_A, H_B, SECRET_A, SECRET_B, read_until_done


def test_rest_requires_auth(client):
    assert client.get("/api/chats").status_code == 401
    assert client.get("/api/chats", headers={"Authorization": "Bearer nope"}).status_code == 401
    assert client.get("/api/chats", headers={"Authorization": "Bearer expired-secret"}).status_code == 401
    assert client.get("/api/chats", headers={"Authorization": "Bearer revoked-secret"}).status_code == 401


def test_ws_without_auth_is_closed(client):
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/ws/chat"):
            pass
    assert exc.value.code == 4401


def test_accounts_cannot_see_each_others_chats(client, fake_llm):
    with client.websocket_connect(f"/ws/chat?session={SECRET_A}") as ws:
        ws.send_json({"type": "message", "text": "hello"})
        done = read_until_done(ws)
    chat_id = done["chat_id"]

    assert len(client.get("/api/chats", headers=H_A).json()) == 1
    assert client.get("/api/chats", headers=H_B).json() == []
    assert client.get(f"/api/chats/{chat_id}", headers=H_B).status_code == 404
    assert client.delete(f"/api/chats/{chat_id}", headers=H_B).status_code == 404

    with client.websocket_connect(f"/ws/chat?session={SECRET_B}") as ws:
        ws.send_json({"type": "message", "chat_id": chat_id, "text": "hi"})
        err = ws.receive_json()
        assert err["type"] == "error" and err["code"] == "not_found"

    assert client.get(f"/api/chats/{chat_id}", headers=H_A).status_code == 200
