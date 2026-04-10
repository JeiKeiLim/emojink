"""Redirect engine: resolves emoji codes to original URLs with Redis caching."""

from datetime import datetime, timezone
from urllib.parse import unquote

import redis.asyncio as redis
from fastapi import APIRouter, BackgroundTasks, Depends, Request
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.rate_limit import check_redirect_rate_limit
from app.models.link import Link
from app.redis_client import get_redis
from app.services.analytics import log_click_event

router = APIRouter(tags=["redirect"])


def _extract_request_info(request: Request) -> tuple[str | None, str | None, str | None]:
    """Extract IP, user-agent, referrer from request before it goes out of scope."""
    return (
        request.client.host if request.client else None,
        request.headers.get("user-agent"),
        request.headers.get("referer"),
    )


@router.get("/{emoji_code:path}", dependencies=[Depends(check_redirect_rate_limit)])
async def redirect_to_url(
    emoji_code: str,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
):
    # Decode percent-encoded emoji
    emoji_code = unquote(emoji_code)

    if not emoji_code or emoji_code.startswith("_next"):
        return JSONResponse(status_code=404, content={"detail": "Not found"})

    cache_key = f"link:{emoji_code}"

    # Extract request info now (before response closes the connection)
    ip_address, user_agent, referrer = _extract_request_info(request)

    # Check Redis cache first
    cached_url = await redis_client.get(cache_key)
    if cached_url:
        # Still need to check expiration from DB and increment click_count
        result = await db.execute(select(Link).where(Link.emoji_code == emoji_code))
        link = result.scalar_one_or_none()
        if link is None:
            await redis_client.delete(cache_key)
            return JSONResponse(status_code=404, content={"detail": "Link not found"})

        if link.expires_at and link.expires_at.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
            await redis_client.delete(cache_key)
            return JSONResponse(status_code=410, content={"detail": "Link expired"})

        # Increment click count
        await db.execute(
            update(Link).where(Link.id == link.id).values(click_count=Link.click_count + 1)
        )
        await db.commit()

        # Log click event asynchronously
        background_tasks.add_task(log_click_event, link.id, ip_address, user_agent, referrer)

        return RedirectResponse(url=cached_url, status_code=302)

    # Cache miss — query PostgreSQL
    result = await db.execute(select(Link).where(Link.emoji_code == emoji_code))
    link = result.scalar_one_or_none()

    if link is None:
        return JSONResponse(status_code=404, content={"detail": "Link not found"})

    # Check expiration
    if link.expires_at and link.expires_at.replace(tzinfo=timezone.utc) < datetime.now(timezone.utc):
        return JSONResponse(status_code=410, content={"detail": "Link expired"})

    # Populate Redis cache
    if link.expires_at:
        ttl_seconds = int((link.expires_at.replace(tzinfo=timezone.utc) - datetime.now(timezone.utc)).total_seconds())
        if ttl_seconds > 0:
            await redis_client.set(cache_key, link.original_url, ex=ttl_seconds)
    else:
        await redis_client.set(cache_key, link.original_url)

    # Increment click count
    await db.execute(
        update(Link).where(Link.id == link.id).values(click_count=Link.click_count + 1)
    )
    await db.commit()

    # Log click event asynchronously
    background_tasks.add_task(log_click_event, link.id, ip_address, user_agent, referrer)

    return RedirectResponse(url=link.original_url, status_code=302)
