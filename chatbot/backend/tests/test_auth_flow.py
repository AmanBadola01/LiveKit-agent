"""Same-origin auth: login proxy sets a host cookie, me/logout work off it."""
import httpx

from .conftest import SECRET_A


def _install_mock(monkeypatch, handler):
    from app.main import app

    monkeypatch.setattr(app.state, "http", httpx.AsyncClient(transport=httpx.MockTransport(handler)))


def test_login_success_sets_host_cookie(client, monkeypatch):
    seen = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        assert request.url.path == "/auth/api/auth/login"
        return httpx.Response(
            200,
            json={"ok": True},
            headers={"set-cookie": "session=login-secret-xyz; Path=/; HttpOnly"},
        )

    _install_mock(monkeypatch, handle)
    resp = client.post("/api/auth/login", json={"email": "a@test.dev", "password": "pw"})
    assert resp.status_code == 200
    cookie = resp.headers.get("set-cookie", "")
    assert "session=login-secret-xyz" in cookie and "HttpOnly" in cookie
    assert seen[0].headers["x-forwarded-for"] == "testclient"


def test_login_failure_passthrough(client, monkeypatch):
    def handle(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": "Invalid email or password."})

    _install_mock(monkeypatch, handle)
    resp = client.post("/api/auth/login", json={"email": "a@test.dev", "password": "wrong"})
    assert resp.status_code == 401
    assert resp.json() == {"error": "Invalid email or password."}
    assert "set-cookie" not in resp.headers


def test_login_unreachable_is_503(client, monkeypatch):
    def handle(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    _install_mock(monkeypatch, handle)
    resp = client.post("/api/auth/login", json={"email": "a@test.dev", "password": "pw"})
    assert resp.status_code == 503
    assert "login app" in resp.json()["error"].lower()


def test_me_returns_user_with_cookie(client):
    resp = client.get("/api/auth/me", cookies={"session": SECRET_A})
    assert resp.status_code == 200
    assert resp.json()["user"]["email"] == "a@test.dev"


def test_me_unauthorized_without_cookie(client):
    assert client.get("/api/auth/me").status_code == 401


def test_me_returns_503_when_session_store_broken(client, tmp_path):
    import asyncio

    from app.config import settings
    from app.db import dispose_engines, init_engines

    asyncio.run(dispose_engines())
    init_engines(settings.chatbot_database_url, f"sqlite+aiosqlite:///{tmp_path}/empty.db")
    try:
        resp = client.get("/api/auth/me", cookies={"session": SECRET_A})
        assert resp.status_code == 503
        assert "VOCARI_LOGIN_DATABASE_URL" in resp.json()["detail"]
    finally:
        asyncio.run(dispose_engines())
        init_engines(settings.chatbot_database_url, settings.login_database_url)


def test_logout_clears_cookie_and_proxies(client, monkeypatch):
    seen = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True})

    _install_mock(monkeypatch, handle)
    resp = client.post("/api/auth/logout", cookies={"session": SECRET_A})
    assert resp.status_code == 200
    assert "Max-Age=0" in resp.headers.get("set-cookie", "")
    assert seen[0].headers["cookie"] == f"session={SECRET_A}"
