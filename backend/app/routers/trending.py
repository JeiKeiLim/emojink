import json

import redis.asyncio as redis
from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.link import Link
from app.models.reaction import Reaction
from app.redis_client import get_redis
from app.schemas.trending import TrendingItemResponse, TrendingListResponse

router = APIRouter(prefix="/api/trending", tags=["trending"])

# Bumped to v2 so the F13 reaction fields invalidate the v1 cache on deploy.
TRENDING_CACHE_KEY = "trending:top20:v2"
TRENDING_CACHE_TTL = 60  # seconds


@router.get("", response_model=TrendingListResponse)
async def get_trending(
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
):
    """Return top 20 links by click count. Public endpoint, no auth required.

    Spec §F13: each item includes the single most-used reaction emoji on the
    link and its count, so the frontend can render e.g. ``2.3k · 🔥42``.
    """

    # Try cache first
    cached = await redis_client.get(TRENDING_CACHE_KEY)
    if cached:
        items = json.loads(cached)
        return TrendingListResponse(
            items=[TrendingItemResponse(**item) for item in items]
        )

    # Query DB: top 20 non-expired links by click_count DESC
    from datetime import datetime

    stmt = (
        select(Link)
        .where(
            (Link.expires_at.is_(None)) | (Link.expires_at > datetime.utcnow())
        )
        .order_by(Link.click_count.desc())
        .limit(20)
    )
    result = await db.execute(stmt)
    links = result.scalars().all()

    link_ids = [link.id for link in links]
    top_by_link: dict = {}
    if link_ids:
        reaction_count = func.count(Reaction.id).label("reaction_count")
        reaction_rows = await db.execute(
            select(Reaction.link_id, Reaction.emoji, reaction_count)
            .where(Reaction.link_id.in_(link_ids))
            .group_by(Reaction.link_id, Reaction.emoji)
            .order_by(reaction_count.desc())
        )
        for link_id, emoji, count in reaction_rows.all():
            # First row per link wins (order_by count DESC) → top reaction.
            if link_id not in top_by_link:
                top_by_link[link_id] = (emoji, int(count))

    items = [
        TrendingItemResponse(
            emoji_code=link.emoji_code,
            click_count=link.click_count,
            created_at=link.created_at,
            top_reaction_emoji=top_by_link.get(link.id, (None, 0))[0],
            top_reaction_count=top_by_link.get(link.id, (None, 0))[1],
        )
        for link in links
    ]

    # Cache the result
    cache_data = json.dumps(
        [
            {
                "emoji_code": item.emoji_code,
                "click_count": item.click_count,
                "created_at": item.created_at.isoformat(),
                "top_reaction_emoji": item.top_reaction_emoji,
                "top_reaction_count": item.top_reaction_count,
            }
            for item in items
        ]
    )
    await redis_client.set(TRENDING_CACHE_KEY, cache_data, ex=TRENDING_CACHE_TTL)

    return TrendingListResponse(items=items)
