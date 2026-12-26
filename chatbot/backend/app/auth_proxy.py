"""Same-origin auth: the browser talks only to the chatbot, which forwards
login/logout to the login app server-side (no CORS, no duplicated logic).

On successful login the login app's Set-Cookie session secret is mirrored
onto the chatbot's own host cookie. The secret validates against the shared
login DB, so both apps accept the same session."""
import logging
from http.cookies import SimpleCookie

import httpx

log = logging.getLogger(__name__)

SESSION_MAX_AGE = 30 * 24 * 3600

# Login Next.js app uses basePath /auth (see login/next.config.mjs).
LOGIN_AUTH_PREFIX = "/auth"


def login_app_api_url(login_app_url: str, route: str) -> str:
    base = login_app_url.rstrip("/")
    path = route if route.startswith("/") else f"/{route}"
    return f"{base}{LOGIN_AUTH_PREFIX}{path}"


def _forward_headers(request) -> dict:
    headers: dict = {}
    if request.client and request.client.host:
        # Login rate-limits by IP: forward the real client, else every
        # chatbot user shares one bucket.
        headers["X-Forwarded-For"] = request.client.host
    ua = request.headers.get("user-agent")
    if ua:
        headers["User-Agent"] = ua
    return headers


def extract_set_cookie_secret(set_cookie_headers: list, cookie_name: str) -> str | None:
    jar: SimpleCookie = SimpleCookie()
    for header in set_cookie_headers:
        try:
            jar.load(header)
        except Exception:
            continue
    morsel = jar.get(cookie_name)
    return morsel.value if morsel and morsel.value else None


async def proxy_login(request, payload: dict, settings, http: httpx.AsyncClient):
    """Returns (status_code, body, session_secret_or_None)."""
    try:
        resp = await http.post(
            login_app_api_url(settings.login_app_url, "/api/auth/login"),
            json=payload,
            headers=_forward_headers(request),
        )
    except httpx.RequestError as exc:
        log.warning("Login app unreachable: %s", exc)
        return 503, {"error": "Login service is unreachable. Is the login app running?"}, None
    try:
        body = resp.json()
    except ValueError:
        body = {"error": "Login service returned an unexpected response."}
    if resp.status_code != 200:
        return resp.status_code, body, None
    secret = extract_set_cookie_secret(
        resp.headers.get_list("set-cookie"), settings.session_cookie_name
    )
    if not secret:
        log.warning("Login 200 without a session cookie")
        return 502, {"error": "Login succeeded but no session was issued."}, None
    return 200, body, secret


async def proxy_logout(request, settings, http: httpx.AsyncClient) -> None:
    from .auth import extract_secret  # local import: auth never imports this module

    headers = _forward_headers(request)
    secret = extract_secret(request, settings.session_cookie_name)
    if secret:
        headers["Cookie"] = f"{settings.session_cookie_name}={secret}"
    try:
        await http.post(
            login_app_api_url(settings.login_app_url, "/api/auth/logout"), headers=headers
        )
    except httpx.RequestError as exc:
        log.warning("Logout proxy failed (local cookie still cleared): %s", exc)
