"""Shared chat context + voice turn persistence for text↔voice handoff."""
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

from . import chats
from .auth import AuthUser, SessionStoreError, authenticate_request
from .config import settings
from .db import chat_session
from .rag.prompts import NOT_FOUND
from .turn_plan import build_voice_hint, plan_user_turn, speak_pages_label

log = logging.getLogger(__name__)

router = APIRouter(tags=["voice-handoff"])

VOICE_CONTEXT_LIMIT = 16


# Ready-PDF summary shared by both voice context responses.
def _doc_payload(doc):
    if doc is None:
        return None
    return {
        "id": doc.id,
        "filename": doc.filename,
        "page_count": doc.page_count,
        "status": doc.status,
    }


class VoiceTurnIn(BaseModel):
    user_id: str
    chat_id: str
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=8000)


class ChatVoiceMessageIn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=8000)


async def _http_user(request: Request) -> AuthUser:
    try:
        user = await authenticate_request(request, settings.session_cookie_name)
    except SessionStoreError as e:
        raise HTTPException(status_code=503, detail=str(e))
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    return user


def _check_voice_secret(header: str) -> None:
    import hmac

    if not settings.voice_report_secret:
        raise HTTPException(status_code=503, detail="Voice reporting is not configured.")
    if not hmac.compare_digest(header or "", settings.voice_report_secret):
        raise HTTPException(status_code=403, detail="Bad voice report secret.")


@router.get("/api/chats/{chat_id}/voice-context")
async def voice_context(chat_id: str, user: AuthUser = Depends(_http_user)):
    """Recent turns for seeding the voice agent (same chat_id as text mode)."""
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        rows = await chats.list_messages(db, chat.id)
        tail = rows[-VOICE_CONTEXT_LIMIT:] if len(rows) > VOICE_CONTEXT_LIMIT else rows
        doc = await chats.get_ready_document(db, chat.id, user.id)
    return {
        "chat_id": chat.id,
        "title": chat.title,
        "messages": [{"role": m.role, "content": m.content} for m in tail],
        "has_rag": doc is not None,
        "document": _doc_payload(doc),
    }


@router.get("/api/voice/internal/context")
async def voice_internal_context(
    chat_id: str,
    user_id: str,
    x_vocari_voice_secret: str = Header(default=""),
):
    """Worker-only: fetch voice context with the shared report secret."""
    _check_voice_secret(x_vocari_voice_secret)
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user_id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        rows = await chats.list_messages(db, chat.id)
        tail = rows[-VOICE_CONTEXT_LIMIT:] if len(rows) > VOICE_CONTEXT_LIMIT else rows
        doc = await chats.get_ready_document(db, chat.id, user_id)
    return {
        "chat_id": chat.id,
        "title": chat.title,
        "messages": [{"role": m.role, "content": m.content} for m in tail],
        "has_rag": doc is not None,
        "document": _doc_payload(doc),
    }


@router.post("/api/chats/{chat_id}/voice-message")
async def chat_voice_message(
    chat_id: str, body: ChatVoiceMessageIn, user: AuthUser = Depends(_http_user)
):
    """Browser: save a voice line on this chat (logged-in cookie)."""
    text = body.content.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Empty content")
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, chat_id, user.id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        if await chats.is_duplicate_voice_turn(db, chat.id, body.role, text):
            return {"ok": True, "deduped": True}
        persona = None
        if body.role == "assistant":
            persona = getattr(chat, "persona", None) or "general"
        await chats.add_message(db, chat.id, body.role, text, model="voice", persona=persona)
        await chats.touch_chat(db, chat)
    return {"ok": True}


@router.post("/api/voice/turns")
async def voice_turn(body: VoiceTurnIn, x_vocari_voice_secret: str = Header(default="")):
    """Worker-only: append a voice turn to the shared chat transcript."""
    _check_voice_secret(x_vocari_voice_secret)
    text = body.content.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Empty content")
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, body.chat_id, body.user_id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        if await chats.is_duplicate_voice_turn(db, chat.id, body.role, text):
            return {"ok": True, "deduped": True}
        persona = None
        if body.role == "assistant":
            persona = getattr(chat, "persona", None) or "general"
        await chats.add_message(db, chat.id, body.role, text, model="voice", persona=persona)
        await chats.touch_chat(db, chat)
    return {"ok": True}
class RagTurnIn(BaseModel):
    chat_id: str
    user_id: str
    text: str = Field(max_length=4000)


@router.post("/api/voice/internal/rag-turn")
async def voice_internal_rag_turn(
    body: RagTurnIn,
    request: Request,
    x_vocari_voice_secret: str = Header(default=""),
):
    """Worker-only: plan one voice turn against the shared PDF (no LLM call here)."""
    _check_voice_secret(x_vocari_voice_secret)
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Empty content")
    async with chat_session() as db:
        chat = await chats.get_chat_for_user(db, body.chat_id, body.user_id)
        if chat is None:
            raise HTTPException(status_code=404, detail="Chat not found")
        plan = await plan_user_turn(
            db, chat.id, chat.user_id, text, request.app.state.http, latest_saved=False
        )
    if plan["not_found"]:
        return {"route": "not_found", "reply_hint": NOT_FOUND, "speak_pages": ""}
    if plan["route"] == "rag":
        return {
            "route": "rag",
            "reply_hint": build_voice_hint(plan["chunks"]),
            "speak_pages": speak_pages_label(plan["chunks"]),
        }
    return {"route": "chat", "reply_hint": "", "speak_pages": ""}
