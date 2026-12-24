"""Engine URL handling: postgres:// is normalized, garbage fails clearly."""
import pytest

from app.db import init_engines


def test_postgres_scheme_is_normalized_to_asyncpg():
    import asyncio

    import app.db as dbmod

    init_engines("postgres://u:p@localhost/db", "sqlite+aiosqlite:///:memory:")
    try:
        assert dbmod._chat_engine.url.drivername == "asyncpg"
        assert str(dbmod._chat_engine.url).startswith("postgresql+asyncpg://")
    finally:
        asyncio.run(dbmod.dispose_engines())


def test_unknown_scheme_raises_clear_error():
    with pytest.raises(RuntimeError, match=r"postgresql\+asyncpg://"):
        init_engines("mysql://u:p@localhost/db", "sqlite+aiosqlite:///:memory:")
