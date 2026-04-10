"""Async Redis client for caching."""

from collections.abc import AsyncGenerator

import redis.asyncio as redis

from app.config import settings

_redis_pool: redis.Redis | None = None


async def get_redis() -> AsyncGenerator[redis.Redis, None]:
    """FastAPI dependency that yields an async Redis connection."""
    global _redis_pool
    if _redis_pool is None:
        _redis_pool = redis.from_url(settings.REDIS_URL, decode_responses=True)
    yield _redis_pool
