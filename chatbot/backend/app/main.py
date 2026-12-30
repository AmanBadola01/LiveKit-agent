"""Vocari chatbot API: REST for chats/history, WebSocket for fast streaming.

Auth is same-origin: the browser logs in here (POST /api/auth/login, proxied
to the login app), keeps a host cookie, and GET /api/auth/me reports who is
signed in. One PDF per chat powers RAG answers; the router opens RAG only for
document questions. WebSocket protocol (client -> server):
  {"type": "message", "chat_id": "<optional>", "text": "..."}
  {"type": "stop"}  cancels the in-flight reply
  {"type": "ping"}
Server -> client: typing | token | sentence | done | stopped | error | pong.
`sentence` events carry stable ids (s1, s2, ...) so Cartesia TTS can plug in
next phase without touching this loop.
Voice (LiveKit, see voice_api.py): POST /api/voice/token mints a room token,
POST /api/voice/dispatch brings the agent in, POST /api/voice/usage takes the
worker's per-call report, GET /api/voice/sessions lists the user's calls.
"""
import asyncio
import logging
import re
import time
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from . import chats, memories
from .auth import AuthUser, SessionStoreError, authenticate_request
from .auth_proxy import SESSION_MAX_AGE, proxy_login, proxy_logout
from .config import settings
from .db import chat_session, dispose_engines, init_chatbot_db, init_engines, login_session
from .llm import LLMFullyDown, stream_chat
from .memory import build_messages, build_rag_messages, maybe_update_summary
from .personas import PERSONAS, list_personas
from .rag import ingest as rag_ingest
from .rag import retrieve as rag_retrieve
from .rag import router as rag_router
from .rag import store as rag_store
from .rag.prompts import NOT_FOUND
from .ratelimit import RateLimited, check_rate_limit
from .safety import (
    InjectionBlocked,
    InputTooLong,
    check_input_length,
    redact_pii,
    screen_injection,
)
from .schemas import ChatCreate, ChatDetail, ChatOut, ChatPersonaUpdate, DocumentOut, LoginIn, MemoryIn, MemoryOut, MessageOut, PersonaOut
from .turnlog import log_turn
from .turn_plan import plan_user_turn
from .chat_tts_routes import router as chat_tts_router
from .voice_api import router as voice_router
from .voice_handoff import router as voice_handoff_router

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
    import asyncio
    from .db import chat_session
    from . import memories

    async def _memory_embedding_backfill() -> None:
        try:
            from .config import settings as cfg

            async with chat_session() as db:
                n = await memories.backfill_missing_embeddings(db, cfg)
            if n:
                log.info("Backfilled %d user memory embeddings", n)
        except Exception as exc:
            log.warning("Memory embedding backfill skipped: %s", exc)

    async def _chat_vector_backfill() -> None:
        try:
            from .config import settings as cfg
            from . import message_vectors

            if not cfg.chat_vectors_enabled:
                return
            async with chat_session() as db:
                n = await message_vectors.backfill_from_messages(db, cfg)
            if n:
                log.info("Backfilled %d chat messages into pgvector", n)
        except Exception as exc:
            log.warning("Chat vector backfill skipped: %s", exc)

    asyncio.create_task(_memory_embedding_backfill())
    asyncio.create_task(_chat_vector_backfill())

    app.state.http = httpx.AsyncClient(timeout=timeout)
    from livekit.agents import utils as lk_utils

    async with lk_utils.http_context.open():
        yield
    await app.state.http.aclose()
    await dispose_engines()


app = FastAPI(title=settings.app_name, lifespan=lifespan)
# Basic phase: permissive CORS so the simple page works anywhere. Tighten to
# the real origin before exposing this beyond local dev.
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)

_NO_STORE_HTML = {"Cache-Control": "no-store, must-revalidate", "Pragma": "no-cache"}


@app.middleware("http")
async def disable_html_caching(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path == "/" or path.endswith(".html"):
        ct = (response.headers.get("content-type") or "").lower()
        if "text/html" in ct or path == "/":
            for key, value in _NO_STORE_HTML.items():
                response.headers[key] = value
    return response


app.include_router(voice_router)
app.include_router(chat_tts_router)
app.include_router(voice_handoff_router)


async def http_user(request: Request) -> AuthUser:
    try:
        user = await authenticate_request(request, settings.session_cookie_name)
    except SessionStoreError as e:
        raise HTTPException(status_code=503, detail=str(e))
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    return user


def _persona_of(chat) -> str:
    # Chat persona for API output (old/blank rows read as general).
    return getattr(chat, "persona", None) or "general"


@app.get("/api/health")
async def health():
    return {"ok": True}


@app.get("/api/config")
async def public_config():
    return {"loginAppUrl": settings.login_app_url}


@app.get("/api/personas", response_model=list[PersonaOut])
async def get_personas(user: AuthUser = Depends(http_user)):
    del user  # auth gate only; the list itself is static
    return list_personas()


@app.get("/api/memories", response_model=list[MemoryOut])
async def list_memories(user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        rows = await memories.list_memories(db, user.id)
        return [
            MemoryOut(id=r.id, fact=r.fact, source=r.source or "explicit",
                      created_at=r.created_at)
            for r in rows
        ]


@app.post("/api/memories", response_model=MemoryOut, status_code=201)
async def create_memory(body: MemoryIn, user: AuthUser = Depends(http_user)):
    fact = (body.fact or "").strip()
    if not fact:
        raise HTTPException(status_code=400, detail="Empty memory")
    async with chat_session() as db:
        row = await memories.add_memory(
            db, user.id, fact, source="explicit",
            max_facts=settings.memory_max_facts,
            max_chars=settings.memory_fact_max_chars,
        )
        return MemoryOut(id=row.id, fact=row.fact, source=row.source or "explicit",
                         created_at=row.created_at)


if settings.chat_vectors_debug_api:

    @app.get("/api/debug/chat-vectors/stats")
    async def debug_chat_vector_stats(user: AuthUser = Depends(http_user)):
        from . import message_vectors

        async with chat_session() as db:
            n = await message_vectors.count_user_chunks(db, user.id)
        return {"user_id": user.id, "chunk_count": n, "enabled": settings.chat_vectors_enabled}

    @app.get("/api/debug/chat-vectors/search")
    async def debug_chat_vector_search(q: str, user: AuthUser = Depends(http_user)):
        from . import message_vectors

        async with chat_session() as db:
            hits = await message_vectors.recall_for_prompt(db, user.id, q, settings)
        return {
            "query": q,
            "hits": [
                {
                    "chat_id": h["chat_id"],
                    "seq": h["seq"],
                    "role": h["role"],
                    "content": h["content"],
                    "distance": float(h["distance"]),
                }
                for h in hits
            ],
        }

    @app.post("/api/debug/chat-vectors/backfill")
    async def debug_chat_vector_backfill(user: AuthUser = Depends(http_user)):
        from . import message_vectors

        del user
        async with chat_session() as db:
            n = await message_vectors.backfill_from_messages(db, settings)
        return {"indexed": n}


@app.delete("/api/memories")
async def clear_memories(user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        n = await memories.clear_memories(db, user.id)
    return {"deleted": n}


@app.delete("/api/memories/{mem_id}", status_code=204)
async def delete_memory(mem_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        if not await memories.delete_memory(db, user.id, mem_id):
            raise HTTPException(status_code=404, detail="Memory not found")
    return None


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
    pid = (body.persona or "general").strip().lower() or "general"
    if pid not in PERSONAS:
        raise HTTPException(status_code=400, detail="Unknown persona")
    async with chat_session() as db:
        chat = await chats.create_chat(db, user.id, body.title or "New chat", persona=pid)
        return ChatOut(
            id=chat.id, title=chat.title, persona=_persona_of(chat),
            created_at=chat.created_at, updated_at=chat.updated_at
        )


@app.get("/api/chats", response_model=list[ChatOut])
async def list_chats(user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        rows = await chats.list_chats(db, user.id)
        return [
            ChatOut(id=c.id, title=c.title, persona=_persona_of(c),
                    created_at=c.created_at, updated_at=c.updated_at)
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
            persona=_persona_of(chat),
            created_at=chat.created_at,
            updated_at=chat.updated_at,
            messages=[
                MessageOut(
                    id=m.id,
                    role=m.role,
                    content=m.content,
                    model=m.model,
                    persona=getattr(m, "persona", None),
                    created_at=m.created_at,
                )
                for m in msgs
            ],
        )


@app.patch("/api/chats/{chat_id}", response_model=ChatOut)
async def update_chat_persona(
    chat_id: str, body: ChatPersonaUpdate, user: AuthUser = Depends(http_user)
):
    pid = (body.persona or "").strip().lower()
    if pid not in PERSONAS:
        raise HTTPException(status_code=400, detail="Unknown persona")
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        chat.persona = pid
        await db.commit()
        await db.refresh(chat)
        return ChatOut(
            id=chat.id, title=chat.title, persona=_persona_of(chat),
            created_at=chat.created_at, updated_at=chat.updated_at
        )


@app.delete("/api/chats/{chat_id}", status_code=204)
async def delete_chat(chat_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        for m in await chats.list_messages(db, chat.id):
            await db.delete(m)
        doc = await chats.get_chat_document(db, chat.id, user.id)
        if doc is not None:
            try:
                collection = rag_store.get_collection(settings)
                await asyncio.to_thread(rag_store.delete_chat_chunks, collection, chat.id, user.id)
            except Exception as exc:
                log.warning("Chunk cleanup failed for %s: %s", chat.id, exc)
            await chats.delete_document(db, doc)
        await chats.delete_chat(db, chat)
    return None


def doc_to_out(doc) -> DocumentOut:
    if doc.status == "ready":
        progress = 100
    elif doc.stage == "extracting" and doc.total_pages:
        progress = 10 + int(40 * doc.processed_pages / max(doc.total_pages, 1))
    elif doc.stage == "extracting":
        progress = 10
    elif doc.stage == "chunking":
        progress = 55
    elif doc.stage == "embedding":
        progress = 75
    else:
        progress = 100 if doc.status == "failed" else 5
    return DocumentOut(
        id=doc.id,
        filename=doc.filename,
        size_bytes=doc.size_bytes,
        page_count=doc.page_count,
        chunk_count=doc.chunk_count,
        status=doc.status,
        stage=doc.stage,
        progress=progress,
        error=doc.error,
        created_at=doc.created_at,
    )


@app.post("/api/chats/{chat_id}/documents", response_model=DocumentOut, status_code=201)
async def upload_document(chat_id: str, file: UploadFile, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        filename = (file.filename or "document.pdf").lower()
        if not filename.endswith(".pdf"):
            raise HTTPException(status_code=400, detail="Only PDF files are accepted.")
        max_bytes = settings.max_pdf_mb * 1024 * 1024
        data = bytearray()
        while True:
            piece = await file.read(1024 * 1024)
            if not piece:
                break
            data += piece
            if len(data) > max_bytes:
                raise HTTPException(
                    status_code=413, detail=f"PDF exceeds the {settings.max_pdf_mb}MB limit."
                )
        if bytes(data[:4]) != b"%PDF":
            raise HTTPException(status_code=400, detail="That file is not a valid PDF.")
        existing = await chats.get_chat_document(db, chat.id, user.id)
        if existing is not None:
            try:
                collection = rag_store.get_collection(settings)
                await asyncio.to_thread(rag_store.delete_chat_chunks, collection, chat.id, user.id)
            except Exception as exc:
                log.warning("Old chunk cleanup failed for %s: %s", chat.id, exc)
            await chats.delete_document(db, existing)
        doc = await chats.create_document(db, chat.id, user.id, file.filename or "document.pdf", len(data))
        asyncio.create_task(rag_ingest.ingest_pdf(doc.id, bytes(data), settings, chat_session))
        return doc_to_out(doc)


@app.get("/api/chats/{chat_id}/documents", response_model=list[DocumentOut])
async def list_documents(chat_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        doc = await chats.get_chat_document(db, chat.id, user.id)
        return [doc_to_out(doc)] if doc else []


@app.get("/api/chats/{chat_id}/documents/{doc_id}", response_model=DocumentOut)
async def get_document(chat_id: str, doc_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        doc = await chats.get_document(db, doc_id)
        if doc is None or doc.chat_id != chat.id:
            raise HTTPException(status_code=404, detail="Document not found")
        return doc_to_out(doc)


@app.delete("/api/chats/{chat_id}/documents/{doc_id}", status_code=204)
async def delete_document(chat_id: str, doc_id: str, user: AuthUser = Depends(http_user)):
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        doc = await chats.get_document(db, doc_id)
        if doc is None or doc.chat_id != chat.id:
            raise HTTPException(status_code=404, detail="Document not found")
        try:
            collection = rag_store.get_collection(settings)
            await asyncio.to_thread(rag_store.delete_chat_chunks, collection, chat.id, user.id)
        except Exception as exc:
            log.warning("Chunk cleanup failed for %s: %s", chat.id, exc)
        await chats.delete_document(db, doc)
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
        turn_persona = _persona_of(chat)
        _, user_pii = redact_pii(text)
        await chats.add_message(db, chat.id, "user", text, pii_found=user_pii)
        remembered = await memories.save_facts_from_user_message(
            db, user.id, text, settings,
        )

        plan = await plan_user_turn(db, chat.id, user.id, text, http)
        route, citations, doc_id, chunks = plan["route"], plan["citations"], plan["doc_id"], plan["chunks"]
        llm_messages = plan["llm_messages"]
        not_found = route == "rag" and not chunks

        await ws.send_json({"type": "typing", "chat_id": chat.id, "route": route})
        if remembered is not None:
            await ws.send_json({"type": "remembered", "chat_id": chat.id, "fact": remembered.fact})

        async def _not_found_stream():
            yield ("token", NOT_FOUND)

        # Zero evidence: answer the exact sentence, skip the LLM entirely.
        answer_stream = _not_found_stream() if not_found else stream_chat(llm_messages, settings, http)
        splitter = SentenceSplitter()
        full: list[str] = []
        first_token_ms: int | None = None
        model, fallback = ("not-found" if not_found else settings.groq_model), False
        try:
            async for kind, payload in answer_stream:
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
        except Exception:
            log.exception("Turn failed for chat %s", chat.id)
            await ws.send_json({"type": "error", "code": "turn_failed",
                                "message": "Something went wrong answering that.",
                                "chat_id": chat.id})
            return

        for sid, sent in splitter.flush():
            await ws.send_json({"type": "sentence", "chat_id": chat.id, "id": sid, "text": sent})

        answer = "".join(full)
        redacted_user, _ = redact_pii(text)
        redacted_answer, answer_pii = redact_pii(answer)
        await chats.add_message(
            db,
            chat.id,
            "assistant",
            answer,
            pii_found=answer_pii,
            model=model,
            persona=turn_persona,
        )
        await chats.touch_chat(db, chat)
        total_ms = int((time.monotonic() - t0) * 1000)
        await ws.send_json({"type": "done", "chat_id": chat.id, "model": model,
                            "fallback": fallback, "first_token_ms": first_token_ms,
                            "total_ms": total_ms, "route": route, "citations": citations,
                            "doc_id": doc_id})
        distances = [c["distance"] for c in chunks if c.get("distance") is not None]
        log_turn(settings, {
            "user_id": user.id, "chat_id": chat.id, "model": model, "fallback": fallback,
            "user_text": redacted_user, "assistant_text": redacted_answer,
            "first_token_ms": first_token_ms, "total_ms": total_ms,
            "route": route, "doc_id": doc_id, "chunk_count": len(citations),
            "min_distance": min(distances) if distances and route == "rag" else None,
        })
        asyncio.create_task(maybe_update_summary(chat_session, chat.id, settings, http))
        asyncio.create_task(
            memories.maybe_extract_memories(chat_session, chat.id, user.id, settings, http)
        )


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
    _home_index = FRONTEND_DIR / "index.html"

    @app.get("/", include_in_schema=False)
    async def serve_marketing_home():
        return FileResponse(
            _home_index,
            media_type="text/html; charset=utf-8",
            headers=_NO_STORE_HTML,
        )

    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
else:
    log.warning("Frontend dir %s has no index.html; serving API only", FRONTEND_DIR)
