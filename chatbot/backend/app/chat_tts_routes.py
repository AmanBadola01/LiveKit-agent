"""POST /api/chat/tts — speakable audio for a sentence (LiveKit Inference)."""
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from .auth import AuthUser, SessionStoreError, authenticate_request
from .chat_tts import synthesize_wav
from .config import settings

router = APIRouter(tags=["chat-tts"])


class ChatTtsIn(BaseModel):
    sentence_id: str = Field(max_length=16)
    text: str = Field(max_length=4000)


async def _user(request: Request) -> AuthUser:
    try:
        user = await authenticate_request(request, settings.session_cookie_name)
    except SessionStoreError as e:
        raise HTTPException(status_code=503, detail=str(e))
    if user is None:
        raise HTTPException(status_code=401, detail="Sign in required")
    return user


@router.post("/api/chat/tts")
async def chat_tts(body: ChatTtsIn, user: AuthUser = Depends(_user)):
    """Return WAV audio for one sentence (client queues by sentence_id)."""
    del user  # auth gate only
    if not (settings.livekit_url and settings.livekit_api_key and settings.livekit_api_secret):
        raise HTTPException(
            status_code=503,
            detail="Chat speech is not configured (set VOCARI_LIVEKIT_* in backend .env).",
        )
    result = await synthesize_wav(
        livekit_url=settings.livekit_url,
        livekit_api_key=settings.livekit_api_key,
        livekit_api_secret=settings.livekit_api_secret,
        model=settings.chat_tts_model,
        voice=settings.chat_tts_voice,
        display_text=body.text,
    )
    if result is None:
        raise HTTPException(status_code=502, detail="Could not synthesize speech for that text.")
    wav, _sr = result
    return Response(
        content=wav,
        media_type="audio/wav",
        headers={"X-Vocari-Sentence-Id": body.sentence_id},
    )
