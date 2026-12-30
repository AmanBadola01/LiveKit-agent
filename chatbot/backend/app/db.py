"""Async engines for the two databases. Call init_engines() once at startup
(or per test); request code uses chat_session() / login_session().

Postgres URLs may use any of postgres://, postgresql://, or
postgresql+asyncpg:// -- the first two are normalized to the async driver,
so values can be copied verbatim from the login app's DATABASE_URL.
"""
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import text
from sqlalchemy.exc import NoSuchModuleError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from .models import Base, LoginBase

_chat_engine = None
_chat_factory = None
_login_engine = None
_login_factory = None

# Schemes we know how to open. Anything else fails fast with the exact
# format to use, instead of a deep SQLAlchemy/DBAPI import error.
_KNOWN_SCHEMES = (
    "sqlite",
    "sqlite+aiosqlite",
    "postgresql",
    "postgresql+asyncpg",
    "postgres",
)

_URL_HINT = (
    "Postgres URLs must look like postgresql+asyncpg://user:pass@host/db "
    "(plain postgres:// is also accepted)."
)


def _normalize(url: str) -> str:
    if url.startswith("postgres://"):
        return "postgresql+asyncpg://" + url[len("postgres://"):]
    if url.startswith("postgresql://") and not url.startswith("postgresql+asyncpg://"):
        return "postgresql+asyncpg://" + url[len("postgresql://"):]
    return url


def _engine(url: str, label: str):
    scheme = url.split("://", 1)[0] if "://" in url else url
    if scheme not in _KNOWN_SCHEMES:
        raise RuntimeError(f"Bad {label} URL scheme ({scheme}://). " + _URL_HINT)
    try:
        return create_async_engine(_normalize(url), pool_pre_ping=True)
    except NoSuchModuleError as exc:
        raise RuntimeError(f"Bad {label} URL scheme ({scheme}://). " + _URL_HINT) from exc


def init_engines(chat_url: str, login_url: str) -> None:
    global _chat_engine, _chat_factory, _login_engine, _login_factory
    _chat_engine = _engine(chat_url, "chatbot database")
    _chat_factory = async_sessionmaker(_chat_engine, expire_on_commit=False)
    _login_engine = _engine(login_url, "login database")
    _login_factory = async_sessionmaker(_login_engine, expire_on_commit=False)


async def dispose_engines() -> None:
    if _chat_engine is not None:
        await _chat_engine.dispose()
    if _login_engine is not None:
        await _login_engine.dispose()


def chat_session():
    assert _chat_factory is not None, "engines not initialized"
    return _chat_factory()


def login_session():
    assert _login_factory is not None, "engines not initialized"
    return _login_factory()


def _ensure_persona_columns(sync_conn) -> None:
    insp = sa_inspect(sync_conn)
    tables = set(insp.get_table_names())
    if "chats" in tables:
        chat_cols = {c["name"] for c in insp.get_columns("chats")}
        if "persona" not in chat_cols:
            sync_conn.execute(text("ALTER TABLE chats ADD COLUMN persona VARCHAR(32)"))
    if "messages" in tables:
        msg_cols = {c["name"] for c in insp.get_columns("messages")}
        if "persona" not in msg_cols:
            sync_conn.execute(text("ALTER TABLE messages ADD COLUMN persona VARCHAR(32)"))


async def init_chatbot_db() -> None:
    """Create chatbot-owned tables. Never touches the login database."""
    assert _chat_engine is not None, "engines not initialized"
    async with _chat_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_ensure_persona_columns)


async def init_login_mirror_db() -> None:
    """Create the dev/test mirror of the login schema.

    Only ever run against a scratch LOGIN_DATABASE_URL (SQLite file).
    The real login Postgres is migrated by the login app.
    """
    assert _login_engine is not None, "engines not initialized"
    async with _login_engine.begin() as conn:
        await conn.run_sync(LoginBase.metadata.create_all)
