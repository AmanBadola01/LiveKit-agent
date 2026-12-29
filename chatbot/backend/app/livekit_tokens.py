"""LiveKit room tokens + explicit agent dispatch.

Inference-only design: the backend never holds STT/LLM/TTS provider keys,
only the LiveKit Cloud keypair."""
import json
import uuid

from livekit import api


def mint_voice_token(
    settings,
    user_id: str,
    user_name: str | None,
    *,
    chat_id: str | None = None,
) -> dict:
    """One room per call: vocari-<user_id>-<random>."""
    room = f"{settings.voice_room_prefix}{user_id}-{uuid.uuid4().hex[:8]}"
    token = api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
    token = (
        token.with_identity(f"vocari-{user_id}")
        .with_name(user_name or "Vocari user")
        .with_grants(api.VideoGrants(room_join=True, room=room))
    )
    if chat_id:
        token = token.with_metadata(json.dumps({"chat_id": chat_id, "user_id": user_id}))
    jwt = token.to_jwt()
    return {"url": settings.livekit_url, "token": jwt, "room": room}


async def dispatch_voice_agent(
    settings,
    room: str,
    *,
    chat_id: str | None = None,
    user_id: str | None = None,
) -> None:
    """Ask the named worker to join the room (explicit dispatch)."""
    metadata = ""
    if chat_id and user_id:
        metadata = json.dumps({"chat_id": chat_id, "user_id": user_id})
    async with api.LiveKitAPI(
        settings.livekit_url, settings.livekit_api_key, settings.livekit_api_secret
    ) as lkapi:
        req = api.CreateAgentDispatchRequest(
            room=room, agent_name=settings.voice_agent_name, metadata=metadata
        )
        await lkapi.agent_dispatch.create_dispatch(req)
