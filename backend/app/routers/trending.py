import json

import redis.asyncio as redis
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.link import Link
from app.redis_client import get_redis
from app.schemas.trending import TrendingItemResponse, TrendingListResponse

router = APIRouter(prefix="/api/trending", tags=["trending"])

TRENDING_CACHE_KEY = "trending:top20"
TRENDING_CACHE_TTL = 60  # seconds


@router.get("", response_model=TrendingListResponse)
async def get_trending(
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
):
    """Return top 20 links by click count. Public endpoint, no auth required."""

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

    items = [
        TrendingItemResponse(
            emoji_code=link.emoji_code,
            click_count=link.click_count,
            created_at=link.created_at,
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
            }
            for item in items
        ]
    )
    await redis_client.set(TRENDING_CACHE_KEY, cache_data, ex=TRENDING_CACHE_TTL)

    return TrendingListResponse(items=items)
