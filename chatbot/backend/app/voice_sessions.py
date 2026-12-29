"""Voice call storage: one row per finished call (transcript + usage).
The usage screens read these rows; LiveKit itself is never queried live."""
import json

from sqlalchemy import select

from .models import VoiceSession

_IDENTITY_PREFIX = "vocari-"


def strip_identity(identity: str | None) -> str:
    """Room identity back to the Vocari user id ('' when unknown)."""
    if identity and identity.startswith(_IDENTITY_PREFIX):
        return identity[len(_IDENTITY_PREFIX):]
    return ""


async def record_session(db, identity, room, duration_s, turns, usage) -> VoiceSession:
    row = VoiceSession(
        user_id=strip_identity(identity),
        room=room,
        duration_s=max(int(duration_s or 0), 0),
        turns_json=json.dumps(turns or []),
        usage_json=json.dumps(usage or {}),
    )
    db.add(row)
    await db.commit()
    return row


async def list_user_sessions(db, user_id: str, limit: int = 50) -> list:
    res = await db.execute(
        select(VoiceSession)
        .where(VoiceSession.user_id == user_id)
        .order_by(VoiceSession.created_at.desc())
        .limit(limit)
    )
    return list(res.scalars().all())
