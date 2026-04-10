"""Share card PNG route (spec §F5).

``GET /api/share/{link_id}/card.png`` returns a server-rendered 1200x628
PNG for social crawlers (used by the interstitial's ``og:image``). The
endpoint is intentionally public — bots never carry a cookie — and is
cached in Redis for 24 hours under ``sharecard:{link_id}``. The cache
round-trips through base64 because the project's shared Redis client is
configured with ``decode_responses=True``.

Scenario A10 / harness iron law 19: any rendering failure (missing font,
unsupported emoji, QR error) must be absorbed by the service layer — this
route must never 5xx on a bad glyph.
"""

from __future__ import annotations

import base64
import uuid

import redis.asyncio as redis
from fastapi import APIRouter, Depends, Response
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.link import Link
from app.models.reaction import Reaction
from app.models.user_profile import UserProfile
from app.redis_client import get_redis
from app.services import share_card

router = APIRouter(prefix="/api/share", tags=["share"])

CARD_CACHE_TTL_SECONDS = 86400
_PNG_MEDIA_TYPE = "image/png"


def _not_found() -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": "Link not found"})


async def _load_cached_png(redis_client: redis.Redis, cache_key: str) -> bytes | None:
    raw = await redis_client.get(cache_key)
    if not raw:
        return None
    try:
        if isinstance(raw, bytes):
            return base64.b64decode(raw)
        return base64.b64decode(raw.encode("ascii"))
    except (ValueError, TypeError):
        # Corrupt cache entry — drop it so the next request re-renders.
        await redis_client.delete(cache_key)
        return None


async def _store_cached_png(redis_client: redis.Redis, cache_key: str, png: bytes) -> None:
    encoded = base64.b64encode(png).decode("ascii")
    await redis_client.set(cache_key, encoded, ex=CARD_CACHE_TTL_SECONDS)


@router.get("/{link_id}/card.png")
async def get_share_card(
    link_id: str,
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
) -> Response:
    try:
        link_uuid = uuid.UUID(link_id)
    except ValueError:
        return _not_found()

    cache_key = f"sharecard:{link_id}"
    cached = await _load_cached_png(redis_client, cache_key)
    if cached is not None:
        return Response(content=cached, media_type=_PNG_MEDIA_TYPE)

    link = (
        await db.execute(select(Link).where(Link.id == link_uuid))
    ).scalar_one_or_none()
    if link is None:
        return _not_found()

    profile = (
        await db.execute(
            select(UserProfile).where(UserProfile.user_id == link.user_id)
        )
    ).scalar_one_or_none()

    reactions_count = int(
        (
            await db.execute(
                select(func.count(Reaction.id)).where(Reaction.link_id == link.id)
            )
        ).scalar()
        or 0
    )

    png = share_card.render_png(link, profile, reactions_count=reactions_count)
    await _store_cached_png(redis_client, cache_key, png)
    return Response(content=png, media_type=_PNG_MEDIA_TYPE)
