"""Per-user fixed-window rate limit, stored in the chatbot DB (own table so
sharing one Postgres with the login app is safe). For multi-instance scale
this would move to Redis with an atomic increment; one instance is exact."""
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import RateLimit, as_naive_utc, utcnow_naive


class RateLimited(Exception):
    def __init__(self, retry_after_s: int):
        self.retry_after_s = retry_after_s
        super().__init__("Rate limit exceeded")


def _bucket_key(user_id: str, now) -> tuple[str, object]:
    minute = now.replace(second=0, microsecond=0)
    return f"chat:{user_id}:{minute.isoformat()}", minute + timedelta(minutes=1)


async def check_rate_limit(db: AsyncSession, user_id: str, limit_per_min: int) -> None:
    now = utcnow_naive()
    key, expires = _bucket_key(user_id, now)
    row = (await db.execute(select(RateLimit).where(RateLimit.key == key))).scalar_one_or_none()
    if row is None or as_naive_utc(row.expires_at) <= now:
        if row is None:
            db.add(RateLimit(key=key, count=1, expires_at=expires))
        else:
            row.count = 1
            row.expires_at = expires
        await db.commit()
        return
    if row.count >= limit_per_min:
        retry = max(1, int((as_naive_utc(row.expires_at) - now).total_seconds()))
        raise RateLimited(retry)
    row.count += 1
    await db.commit()
