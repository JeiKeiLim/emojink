import uuid

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import get_db
from app.models.link import Link
from app.models.user import User
from app.schemas.analytics import AnalyticsResponse
from app.services.analytics_queries import (
    get_clicks_today,
    get_countries,
    get_devices,
    get_referrers,
    get_timeline,
    get_total_clicks,
    get_unique_countries,
)

router = APIRouter(prefix="/api/links", tags=["analytics"])


@router.get("/{link_id}/analytics", response_model=AnalyticsResponse)
async def link_analytics(
    link_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Link).where(Link.id == link_id))
    link = result.scalar_one_or_none()
    if not link:
        raise HTTPException(status_code=404, detail="Link not found")
    if link.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized")

    total_clicks = await get_total_clicks(db, link_id)
    clicks_today = await get_clicks_today(db, link_id)
    unique_countries = await get_unique_countries(db, link_id)
    timeline = await get_timeline(db, link_id)
    referrers = await get_referrers(db, link_id)
    devices = await get_devices(db, link_id)
    countries = await get_countries(db, link_id)

    return AnalyticsResponse(
        total_clicks=total_clicks,
        clicks_today=clicks_today,
        unique_countries=unique_countries,
        timeline=timeline,
        referrers=referrers,
        devices=devices,
        countries=countries,
    )
