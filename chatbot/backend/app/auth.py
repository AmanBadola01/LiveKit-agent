"""Login-session auth. Validates the login app's opaque session secret with
the exact same rule the login app uses (see login lib/session.ts):

  sha256hex(secret) -> sessions.refresh_hash, revoked_at IS NULL,
  expires_at in the future, joined to users.

Read-only: the chatbot never writes to the login database."""
from dataclasses import dataclass
import hashlib
import logging

from fastapi import Request
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from .db import login_session
from .models import utcnow_naive

log = logging.getLogger(__name__)

AUTH_QUERY = text(
    """
    SELECT u.id AS id, u.email AS email, u.name AS name,
           u.email_verified_at AS email_verified_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.refresh_hash = :h AND s.revoked_at IS NULL AND s.expires_at > :now
    """
)


class SessionStoreError(Exception):
    """The login session database itself is broken/unreachable (routes map
    this to 503, not 401: the user isn't logged out, the store is down)."""


@dataclass
class AuthUser:
    id: str
    email: str
    name: str | None
    email_verified_at: str | None = None


def hash_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode("utf-8")).hexdigest()


async def validate_login_session(secret: str, db: AsyncSession) -> AuthUser | None:
    if not secret:
        return None
    try:
        row = (
            (await db.execute(AUTH_QUERY, {"h": hash_secret(secret), "now": utcnow_naive()}))
            .mappings()
            .first()
        )
    except SQLAlchemyError as exc:
        log.error("Login session store query failed: %s", exc)
        raise SessionStoreError(
            "Session store unavailable. Check VOCARI_LOGIN_DATABASE_URL."
        ) from exc
    if row is None:
        return None
    verified = row["email_verified_at"]
    return AuthUser(
        id=str(row["id"]),
        email=row["email"],
        name=row["name"],
        email_verified_at=str(verified) if verified is not None else None,
    )


def extract_secret(request: Request, cookie_name: str) -> str | None:
    """Cookie first (production same-origin), then Bearer, then ?session= (dev/WS)."""
    if request.cookies.get(cookie_name):
        return request.cookies.get(cookie_name)
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    return request.query_params.get("session")


async def authenticate_request(request: Request, cookie_name: str) -> AuthUser | None:
    secret = extract_secret(request, cookie_name)
    if not secret:
        return None
    async with login_session() as db:
        return await validate_login_session(secret, db)
