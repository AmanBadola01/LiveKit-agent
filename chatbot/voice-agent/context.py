"""Fetch shared chat context and persist voice turns to the chatbot API."""
import logging

import httpx

log = logging.getLogger(__name__)


async def fetch_voice_context(
    backend_url: str, secret: str, chat_id: str, user_id: str
) -> dict | None:
    """Load recent messages for chat_id via the worker-only internal route."""
    if not chat_id or not secret:
        return None
    url = f"{backend_url.rstrip('/')}/api/voice/internal/context"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                url,
                params={"chat_id": chat_id, "user_id": user_id},
                headers={"X-Vocari-Voice-Secret": secret},
            )
        if resp.status_code != 200:
            log.warning("voice context %s: %s", resp.status_code, resp.text[:200])
            return None
        return resp.json()
    except httpx.HTTPError as exc:
        log.warning("voice context fetch failed: %s", exc)
        return None


async def append_voice_turn(
    backend_url: str, secret: str, chat_id: str, user_id: str, role: str, content: str
) -> None:
    """Append one voice turn to the shared chat transcript."""
    if not chat_id or not content.strip() or not secret:
        return
    url = f"{backend_url.rstrip('/')}/api/voice/turns"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                url,
                json={
                    "chat_id": chat_id,
                    "user_id": user_id,
                    "role": role,
                    "content": content.strip(),
                },
                headers={"X-Vocari-Voice-Secret": secret},
            )
        if resp.status_code != 200:
            log.warning("voice turn persist %s: %s", resp.status_code, resp.text[:200])
    except httpx.HTTPError as exc:
        log.warning("voice turn persist failed: %s", exc)
