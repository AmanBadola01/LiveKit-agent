"""Vocari chatbot API: REST for chats/history, WebSocket for fast streaming.

Auth: the browser signs in on the login Next.js app (/auth/login). The
session cookie is shared on localhost across ports; GET /api/auth/me here
validates it against the login DB. POST /api/auth/login remains as a server
proxy for API clients and tests. WebSocket protocol (client -> server):
  {"type": "message", "chat_id": "<optional>", "text": "..."}
  {"type": "stop"}  cancels the in-flight reply
  {"type": "ping"}
Server -> client: typing | token | sentence | done | stopped | error | pong.
`sentence` events carry stable ids (s1, s2, ...) so Cartesia TTS can plug in
next phase without touching this loop.
"""
import asyncio
import logging
import re
import time
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from . import chats
from .auth import AuthUser, SessionStoreError, authenticate_request
from .auth_proxy import SESSION_MAX_AGE, proxy_login, proxy_logout
from .config import settings
from .db import chat_session, dispose_engines, init_chatbot_db, init_engines, login_session
from .llm import LLMFullyDown, stream_chat
from .memory import build_messages, maybe_update_summary
from .ratelimit import RateLimited, check_rate_limit
from .safety import (
    InjectionBlocked,
    InputTooLong,
    check_input_length,
    redact_pii,
    screen_injection,
)
from .schemas import ChatCreate, ChatDetail, ChatOut, LoginIn, MessageOut
from .turnlog import log_turn

log = logging.getLogger(__name__)

FRONTEND_DIR = Path(__file__).resolve().parents[2] / settings.frontend_dir


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_engines(settings.chatbot_database_url, settings.login_database_url)
    await init_chatbot_db()
    try:
        async with login_session() as db:
            await db.execute(text("SELECT 1 FROM sessions LIMIT 1"))
    except Exception as exc:
        log.warning(
            "Login session store unreachable (%s). Sign-in checks will fail until "
            "VOCARI_LOGIN_DATABASE_URL points at the login Postgres.",
            exc,
        )
    timeout = httpx.Timeout(connect=5.0, read=60.0, write=10.0, pool=5.0)
    app.state.http = httpx.AsyncClient(timeout=timeout)
    yield
    await app.state.http.aclose()
    await dispose_engines()


app = FastAPI(title=settings.app_name, lifespan=lifespan)
# Basic phase: permissive CORS so the simple page works anywhere. Tighten to
# the real origin before exposing this beyond local dev.
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)


async def http_user(request: Request) -> AuthUser:
    try:
        user = await authenticate_request(request, settings.session_cookie_name)
    except SessionStoreError as e:
        raise HTTPException(status_code=503, detail=str(e))
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    return user


@app.get("/api/health")
async def health():
    return {"ok": True}


@app.get("/api/config")
async def public_config():
    return {"loginAppUrl": settings.login_app_url}


@app.post("/api/auth/login")
async def login(body: LoginIn, request: Request):
    status, resp_body, secret = await proxy_login(
        request, body.model_dump(), settings, request.app.state.http
    )
    response = JSONResponse(content=resp_body, status_code=status)
    if secret:
        response.set_cookie(
            settings.session_cookie_name,
            secret,
            httponly=True,
            samesite="lax",
            secure=settings.cookie_secure,
            path="/",
            max_age=SESSION_MAX_AGE,
        )
    return response


@app.post("/api/auth/logout")
async def logout(request: Request):
    await proxy_logout(request, settings, request.app.state.http)
    response = JSONResponse(content={"ok": True})
    response.delete_cookie(settings.session_cookie_name, path="/")
    return response


@app.get("/api/auth/me")
async def auth_me(request: Request):
    try:
        user = await authenticate_request(request, settings.session_cookie_name)
    except SessionStoreError as e:
        raise HTTPException(status_code=503, detail=str(e))
    if user is None:
        raise HTTPException(status_code=401, detail="Not signed in.")
    return {
        "user": {
            "id": user.id,
            "email": user.email,
            "name": user.name,
            "email_verified_at": user.email_verified_at,
        }
    }


@app.post("/api/chats", response_model=ChatOut, status_code=201)
async def create_chat(body: ChatCreate, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.create_chat(db, user.id, body.title or "New chat")
        return ChatOut(
            id=chat.id, title=chat.title, created_at=chat.created_at, updated_at=chat.updated_at
        )


@app.get("/api/chats", response_model=list[ChatOut])
async def list_chats(user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        rows = await chats.list_chats(db, user.id)
        return [
            ChatOut(id=c.id, title=c.title, created_at=c.created_at, updated_at=c.updated_at)
            for c in rows
        ]


@app.get("/api/chats/{chat_id}", response_model=ChatDetail)
async def get_chat(chat_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        msgs = await chats.list_messages(db, chat.id)
        return ChatDetail(
            id=chat.id,
            title=chat.title,
            created_at=chat.created_at,
            updated_at=chat.updated_at,
            messages=[
                MessageOut(
                    id=m.id, role=m.role, content=m.content, model=m.model, created_at=m.created_at
                )
                for m in msgs
            ],
        )


@app.delete("/api/chats/{chat_id}", status_code=204)
async def delete_chat(chat_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        for m in await chats.list_messages(db, chat.id):
            await db.delete(m)
        await chats.delete_chat(db, chat)
    return None


class SentenceSplitter:
    """Incremental sentence cutter for the future TTS phase."""

    def __init__(self) -> None:
        self.buf = ""
        self.n = 0

    def feed(self, token: str) -> list[tuple[str, str]]:
        self.buf += token
        return self._drain(final=False)

    def flush(self) -> list[tuple[str, str]]:
        return self._drain(final=True)

    def _drain(self, final: bool) -> list[tuple[str, str]]:
        out = []
        while True:
            m = re.search(r"[.!?]\s|\n", self.buf)
            if not m:
                break
            piece = self.buf[: m.end()].strip()
            self.buf = self.buf[m.end() :]
            if piece:
                self.n += 1
                out.append((f"s{self.n}", piece))
        if final and self.buf.strip():
            self.n += 1
            out.append((f"s{self.n}", self.buf.strip()))
            self.buf = ""
        return out


async def run_turn(
    ws: WebSocket, user: AuthUser, chat_id: str | None, text: str, http: httpx.AsyncClient
) -> None:
    t0 = time.monotonic()
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id) if chat_id else None
        if chat_id and chat is None:
            await ws.send_json({"type": "error", "code": "not_found", "message": "Chat not found"})
            return
        try:
            check_input_length(text, settings.max_input_chars)
            screen_injection(text)
            await check_rate_limit(db, user.id, settings.rate_limit_per_min)
        except InputTooLong as e:
            await ws.send_json({"type": "error", "code": "input_too_long",
                                "message": f"Keep messages under {e.max_chars} characters"})
            return
        except InjectionBlocked:
            await ws.send_json({"type": "error", "code": "blocked",
                                "message": "That message looks like a prompt-injection attempt"})
            return
        except RateLimited as e:
            await ws.send_json({"type": "error", "code": "rate_limited",
                                "message": "Too many messages, slow down a little",
                                "retry_after_s": e.retry_after_s})
            return

        if chat is None:
            chat = await chats.create_chat(db, user.id, text.strip()[:60] or "New chat")
        _, user_pii = redact_pii(text)
        await chats.add_message(db, chat.id, "user", text, pii_found=user_pii)
        llm_messages = await build_messages(db, chat.id, text, settings)
        await ws.send_json({"type": "typing", "chat_id": chat.id})

        splitter = SentenceSplitter()
        full: list[str] = []
        first_token_ms: int | None = None
        model, fallback = settings.groq_model, False
        try:
            async for kind, payload in stream_chat(llm_messages, settings, http):
                if kind == "token":
                    if first_token_ms is None:
                        first_token_ms = int((time.monotonic() - t0) * 1000)
                    full.append(payload)
                    await ws.send_json({"type": "token", "chat_id": chat.id, "text": payload})
                    for sid, sent in splitter.feed(payload):
                        await ws.send_json({"type": "sentence", "chat_id": chat.id,
                                            "id": sid, "text": sent})
                else:
                    model, fallback = payload["model"], payload["fallback"]
        except LLMFullyDown as e:
            await ws.send_json({"type": "error", "code": "llm_down",
                                "message": str(e), "chat_id": chat.id})
            return
        except asyncio.CancelledError:
            try:
                await ws.send_json({"type": "stopped", "chat_id": chat.id})
            except Exception:
                pass
            raise

        for sid, sent in splitter.flush():
            await ws.send_json({"type": "sentence", "chat_id": chat.id, "id": sid, "text": sent})

        answer = "".join(full)
        redacted_user, _ = redact_pii(text)
        redacted_answer, answer_pii = redact_pii(answer)
        await chats.add_message(db, chat.id, "assistant", answer,
                                pii_found=answer_pii, model=model)
        await chats.touch_chat(db, chat)
        total_ms = int((time.monotonic() - t0) * 1000)
        await ws.send_json({"type": "done", "chat_id": chat.id, "model": model,
                            "fallback": fallback, "first_token_ms": first_token_ms,
                            "total_ms": total_ms})
        log_turn(settings, {
            "user_id": user.id, "chat_id": chat.id, "model": model, "fallback": fallback,
            "user_text": redacted_user, "assistant_text": redacted_answer,
            "first_token_ms": first_token_ms, "total_ms": total_ms,
        })
        asyncio.create_task(maybe_update_summary(chat_session, chat.id, settings, http))


@app.websocket("/ws/chat")
async def ws_chat(websocket: WebSocket):
    # WebSocket duck-types as Request here (cookies/headers/query_params).
    try:
        user = await authenticate_request(websocket, settings.session_cookie_name)  # type: ignore[arg-type]
    except SessionStoreError:
        await websocket.close(code=1011)
        return
    if user is None:
        await websocket.close(code=4401)
        return
    await websocket.accept()
    http = websocket.app.state.http
    gen_task: asyncio.Task | None = None
    try:
        while True:
            msg = await websocket.receive_json()
            mtype = msg.get("type")
            if mtype == "ping":
                await websocket.send_json({"type": "pong"})
                continue
            if mtype == "stop":
                if gen_task and not gen_task.done():
                    gen_task.cancel()
                continue
            if mtype != "message":
                await websocket.send_json({"type": "error", "code": "bad_request",
                                           "message": "Unknown message type"})
                continue
            if gen_task and not gen_task.done():
                await websocket.send_json({"type": "error", "code": "busy",
                                           "message": "Still answering; send stop first"})
                continue
            text = (msg.get("text") or "").strip()
            if not text:
                await websocket.send_json({"type": "error", "code": "empty",
                                           "message": "Empty message"})
                continue
            gen_task = asyncio.create_task(run_turn(websocket, user, msg.get("chat_id"), text, http))
    except WebSocketDisconnect:
        if gen_task and not gen_task.done():
            gen_task.cancel()


if (FRONTEND_DIR / "index.html").is_file():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
else:
    log.warning("Frontend dir %s has no index.html; serving API only", FRONTEND_DIR)
