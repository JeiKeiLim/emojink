"""Link CRUD router."""

from datetime import datetime, timedelta
from uuid import UUID

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.middleware.rate_limit import check_create_rate_limit
from app.models.link import Link
from app.models.user import User
from app.redis_client import get_redis
from app.schemas.links import CreateLinkRequest, LinkListResponse, LinkResponse
from app.services.emoji_generator import generate_emoji_code

router = APIRouter(prefix="/api/links", tags=["links"])

EXPIRATION_DELTAS = {
    "1h": timedelta(hours=1),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}


@router.post(
    "",
    response_model=LinkResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(check_create_rate_limit)],
)
async def create_link(
    body: CreateLinkRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
):
    emoji_code = await generate_emoji_code(db)
    expires_at = None
    if body.expiration:
        expires_at = datetime.utcnow() + EXPIRATION_DELTAS[body.expiration]

    link = Link(
        user_id=current_user.id,
        emoji_code=emoji_code,
        original_url=str(body.url),
        expires_at=expires_at,
    )
    db.add(link)
    await db.commit()
    await db.refresh(link)

    # Populate Redis cache
    cache_key = f"link:{emoji_code}"
    if expires_at:
        ttl_seconds = int((expires_at - datetime.utcnow()).total_seconds())
        if ttl_seconds > 0:
            await redis_client.set(cache_key, link.original_url, ex=ttl_seconds)
    else:
        await redis_client.set(cache_key, link.original_url)

    return link


@router.get("", response_model=LinkListResponse)
async def list_links(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Link)
        .where(Link.user_id == current_user.id)
        .order_by(Link.created_at.desc())
    )
    links = result.scalars().all()
    return LinkListResponse(links=links)


@router.delete("/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_link(
    link_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
):
    result = await db.execute(select(Link).where(Link.id == link_id))
    link = result.scalar_one_or_none()
    if link is None:
        raise HTTPException(status_code=404, detail="Link not found")
    if link.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized to delete this link")

    # Remove from Redis cache
    await redis_client.delete(f"link:{link.emoji_code}")

    await db.delete(link)
    await db.commit()
