"""Voice endpoints: room tokens, agent dispatch, call reports, call history.

Browser calls use the normal login cookie (same dependency shape as
main.http_user, repeated here to avoid a main <-> voice_api import cycle).
The worker's usage reports carry the shared VOCARI_VOICE_REPORT_SECRET.
"""
import hmac
import json
import logging

from fastapi import APIRouter, Depends, Header, HTTPException, Request

from . import chats, livekit_tokens, voice_sessions
from .auth import AuthUser, SessionStoreError, authenticate_request
from .config import settings
from .db import chat_session
from .schemas import VoiceDispatchIn, VoiceSessionOut, VoiceTokenIn, VoiceTokenOut, VoiceUsageIn

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/voice", tags=["voice"])


async def _http_user(request: Request) -> AuthUser:
    try:
        user = await authenticate_request(request, settings.session_cookie_name)
    except SessionStoreError as e:
        raise HTTPException(status_code=503, detail=str(e))
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    return user


def _require_livekit() -> None:
    if not (settings.livekit_url and settings.livekit_api_key and settings.livekit_api_secret):
        raise HTTPException(
            status_code=503,
            detail="Voice is not configured yet (VOCARI_LIVEKIT_* in chatbot/backend/.env).",
        )


@router.post("/token", response_model=VoiceTokenOut)
async def voice_token(
    body: VoiceTokenIn | None = None,
    user: AuthUser = Depends(_http_user),
):
    _require_livekit()
    chat_id = body.chat_id if body else None
    if chat_id:
        async with chat_session() as db:
            chat = await chats.get_chat_for_user(db, chat_id, user.id)
            if chat is None:
                raise HTTPException(status_code=404, detail="Chat not found")
    minted = livekit_tokens.mint_voice_token(
        settings, user.id, user.name, chat_id=chat_id
    )
    return VoiceTokenOut(
        url=minted["url"],
        token=minted["token"],
        room=minted["room"],
        chat_id=chat_id,
    )


@router.post("/dispatch")
async def voice_dispatch(body: VoiceDispatchIn, user: AuthUser = Depends(_http_user)):
    _require_livekit()
    expected = f"{settings.voice_room_prefix}{user.id}-"
    if not body.room.startswith(expected):
        raise HTTPException(status_code=403, detail="That room is not yours.")
    try:
        chat_id = body.chat_id
        if chat_id:
            async with chat_session() as db:
                chat = await chats.get_chat_for_user(db, chat_id, user.id)
                if chat is None:
                    raise HTTPException(status_code=404, detail="Chat not found")
        await livekit_tokens.dispatch_voice_agent(
            settings, body.room, chat_id=chat_id, user_id=user.id if chat_id else None
        )
    except HTTPException:
        raise
    except Exception as exc:
        log.warning("Agent dispatch failed for %s: %s", body.room, exc)
        raise HTTPException(
            status_code=502,
            detail="Could not reach the voice agent. Is the worker running?"
        )
    return {"ok": True, "room": body.room}


@router.post("/usage")
async def voice_usage(body: VoiceUsageIn, x_vocari_voice_secret: str = Header(default="")):
    if not settings.voice_report_secret:
        raise HTTPException(status_code=503, detail="Voice reporting is not configured.")
    if not hmac.compare_digest(x_vocari_voice_secret, settings.voice_report_secret):
        raise HTTPException(status_code=403, detail="Bad voice report secret.")
    async with chat_session() as db:
        row = await voice_sessions.record_session(
            db, body.user_id, body.room, body.duration_s, body.turns, body.usage
        )
    return {"ok": True, "id": row.id}


@router.get("/sessions", response_model=list[VoiceSessionOut])
async def voice_sessions_list(user: AuthUser = Depends(_http_user)):
    async with chat_session() as db:
        rows = await voice_sessions.list_user_sessions(db, user.id)
    out = []
    for r in rows:
        try:
            turns = json.loads(r.turns_json)
        except ValueError:
            turns = []
        try:
            usage = json.loads(r.usage_json)
        except ValueError:
            usage = {}
        out.append(
            VoiceSessionOut(
                id=r.id,
                room=r.room,
                duration_s=r.duration_s,
                turns=turns,
                usage=usage,
                created_at=r.created_at,
            )
        )
    return out
