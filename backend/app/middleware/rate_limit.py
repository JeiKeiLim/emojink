"""Redis-based sliding window rate limiting for FastAPI."""

import time
from uuid import UUID

import redis.asyncio as redis
from fastapi import Depends, HTTPException, Request, status

from app.auth import get_current_user
from app.models.user import User
from app.redis_client import get_redis


async def _check_rate_limit(
    redis_client: redis.Redis,
    key: str,
    limit: int,
    window_seconds: int,
) -> None:
    """Sliding window rate limiter using Redis sorted sets.

    Raises HTTPException 429 if limit is exceeded.
    """
    now = time.time()
    window_start = now - window_seconds

    pipe = redis_client.pipeline()
    pipe.zremrangebyscore(key, 0, window_start)
    pipe.zadd(key, {str(now): now})
    pipe.zcard(key)
    pipe.expire(key, window_seconds)
    results = await pipe.execute()

    request_count = results[2]
    if request_count > limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded. Try again later.",
        )


async def check_redirect_rate_limit(
    request: Request,
    redis_client: redis.Redis = Depends(get_redis),
) -> None:
    """300 requests/minute per IP for redirect endpoints."""
    ip = request.client.host if request.client else "unknown"
    key = f"ratelimit:redirect:{ip}"
    await _check_rate_limit(redis_client, key, limit=300, window_seconds=60)


async def check_create_rate_limit(
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
) -> None:
    """50 links/hour per user_id for link creation."""
    key = f"ratelimit:create:{current_user.id}"
    await _check_rate_limit(redis_client, key, limit=50, window_seconds=3600)
