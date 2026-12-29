"""Resolve chat_id / user_id for text↔voice handoff from job or participant metadata."""
import json


def _parse_meta_blob(raw: str) -> tuple[str, str]:
    if not raw or not raw.strip():
        return "", ""
    try:
        meta = json.loads(raw)
    except (json.JSONDecodeError, TypeError):
        return "", ""
    if not isinstance(meta, dict):
        return "", ""
    chat_id = (meta.get("chat_id") or "").strip()
    user_id = (meta.get("user_id") or "").strip()
    return chat_id, user_id


def user_id_from_identity(identity: str) -> str:
    ident = (identity or "").strip()
    prefix = "vocari-"
    if ident.startswith(prefix):
        return ident[len(prefix) :]
    return ""


def resolve_handoff(job_metadata: str, participant_metadata: str, participant_identity: str) -> tuple[str, str]:
    """Prefer dispatch job metadata, then browser participant metadata, then identity."""
    chat_id, user_id = _parse_meta_blob(job_metadata)
    if not chat_id or not user_id:
        c2, u2 = _parse_meta_blob(participant_metadata)
        chat_id = chat_id or c2
        user_id = user_id or u2
    if not user_id:
        user_id = user_id_from_identity(participant_identity)
    return chat_id, user_id