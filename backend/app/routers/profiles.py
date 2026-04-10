"""User profile endpoints (spec §F8-F9).

Envelope: every response is ``{"data": ..., "error": ...}``.

Error codes used:
- ``invalid_format`` (400) — username regex violation
- ``reserved``       (400) — username in reserved list
- ``conflict``       (409) — username already taken (DB unique)
- ``rate_limited``   (429) — >3 username changes in 24h
- ``not_found``      (404) — public profile missing / private
- ``validation``     (422) — patch body failed Pydantic validation
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID

import redis.asyncio as redis
from fastapi import APIRouter, Body, Depends, status
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.core.username import UsernameError, validate_username
from app.database import get_db
from app.models.badge import Badge, UserBadge
from app.models.link import Link
from app.models.user import User
from app.models.user_profile import UserProfile
from app.redis_client import get_redis
from app.schemas.profile import (
    BadgeSummary,
    ProfileRead,
    ProfileStats,
    ProfileUpdate,
    PublicProfileRead,
    UsernameClaim,
)
from app.services.badge_evaluator import award_badges

router = APIRouter(prefix="/api/profiles", tags=["profiles"])

USERNAME_RATE_LIMIT = 3
USERNAME_RATE_WINDOW_SECONDS = 24 * 60 * 60

# Fields backed by NOT NULL columns — PATCH must reject an explicit null
# payload rather than letting SQLAlchemy raise a 500 on commit.
_NOT_NULL_PATCH_FIELDS = {
    "is_public",
    "default_expiration",
    "default_emoji_length",
    "avatar_emoji",
}


def envelope(
    data: Any = None,
    error: Optional[dict[str, Any]] = None,
    status_code: int = status.HTTP_200_OK,
) -> JSONResponse:
    """Wrap any payload in the ``{data, error}`` envelope."""
    return JSONResponse(
        status_code=status_code,
        content={"data": data, "error": error},
    )


def _error(code: str, message: str) -> dict[str, Any]:
    return {"code": code, "message": message}


async def _get_or_create_profile(
    db: AsyncSession, user_id: UUID
) -> UserProfile:
    """Fetch the caller's profile row; lazily create one if the v2 backfill missed them."""
    result = await db.execute(
        select(UserProfile).where(UserProfile.user_id == user_id)
    )
    profile = result.scalar_one_or_none()
    if profile is None:
        profile = UserProfile(user_id=user_id)
        db.add(profile)
        await db.commit()
        await db.refresh(profile)
    return profile


def _serialize_profile(profile: UserProfile) -> dict[str, Any]:
    return ProfileRead.model_validate(profile).model_dump(mode="json")


@router.get("/me")
async def get_my_profile(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    profile = await _get_or_create_profile(db, current_user.id)

    # Run on-demand badge evaluation so the celebration toast fires on the
    # very first profile load after a qualifying action (spec §F11 bullet 3).
    # A freshly-earned badge is one whose earned_at > badges_last_seen_at,
    # which flips ``newly_earned`` to True for exactly one response.
    newly_awarded = await award_badges(current_user.id, db)

    # Refresh the profile snapshot in case award_badges committed side state.
    await db.refresh(profile)

    previous_seen = profile.badges_last_seen_at
    has_fresh_awards = bool(newly_awarded)
    if not has_fresh_awards and previous_seen is not None:
        # The background task may have awarded something since our last
        # call — compare earned_at timestamps against the last-seen marker.
        from app.models.badge import Badge  # local import avoids cycle
        from app.models.user_badge import UserBadge

        fresh_row = (
            await db.execute(
                select(Badge.slug)
                .join(UserBadge, UserBadge.badge_id == Badge.id)
                .where(UserBadge.user_id == current_user.id)
                .where(UserBadge.earned_at > previous_seen)
                .limit(1)
            )
        ).scalar_one_or_none()
        has_fresh_awards = fresh_row is not None
    elif previous_seen is None and not has_fresh_awards:
        # First ever call: any existing rows should still register as "new"
        # so clients can replay the celebration after a data import.
        from app.models.badge import Badge
        from app.models.user_badge import UserBadge

        fresh_row = (
            await db.execute(
                select(Badge.slug)
                .join(UserBadge, UserBadge.badge_id == Badge.id)
                .where(UserBadge.user_id == current_user.id)
                .limit(1)
            )
        ).scalar_one_or_none()
        has_fresh_awards = fresh_row is not None

    # Mark last-seen now so the next /me call only flags things awarded after.
    profile.badges_last_seen_at = datetime.now(timezone.utc).replace(tzinfo=None)
    await db.commit()
    await db.refresh(profile)

    payload = _serialize_profile(profile)
    payload["newly_earned"] = has_fresh_awards
    return envelope(data=payload)


@router.patch("/me")
async def patch_my_profile(
    body: dict[str, Any] = Body(default_factory=dict),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    # Manual Pydantic validation so failures return the {data, error} envelope
    # with a stable 400 code instead of FastAPI's default 422 shape.
    try:
        update = ProfileUpdate.model_validate(body)
    except ValidationError as exc:
        first = exc.errors()[0] if exc.errors() else {"msg": "invalid body"}
        field = ".".join(str(p) for p in first.get("loc", ())) or "body"
        message = f"{field}: {first.get('msg', 'invalid value')}"
        return envelope(
            error=_error("validation", message),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    profile = await _get_or_create_profile(db, current_user.id)

    updates = update.model_dump(exclude_unset=True)

    # Explicit null on a NOT NULL column must be a 400, not a DB 500.
    null_fields = sorted(
        f for f in _NOT_NULL_PATCH_FIELDS if f in updates and updates[f] is None
    )
    if null_fields:
        return envelope(
            error=_error(
                "validation",
                f"Cannot set {', '.join(null_fields)} to null",
            ),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    if not updates:
        return envelope(data=_serialize_profile(profile))

    for field, value in updates.items():
        setattr(profile, field, value)
    profile.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)

    await db.commit()
    await db.refresh(profile)

    return envelope(data=_serialize_profile(profile))


@router.post("/me/username")
async def claim_username(
    body: dict[str, Any] = Body(default_factory=dict),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
) -> JSONResponse:
    # 1) Shape check first — then format + reserved validation (400 on either).
    try:
        claim = UsernameClaim.model_validate(body)
    except ValidationError:
        return envelope(
            error=_error("invalid_format", "username is required"),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    try:
        normalized = validate_username(claim.username)
    except UsernameError as exc:
        return envelope(
            error=_error(exc.code, exc.message),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    # 2) Rate limit: 3 changes per user per 24h window (Iron Law 4, spec §F8).
    rate_key = f"ratelimit:username:{current_user.id}"
    current_count = await redis_client.incr(rate_key)
    if current_count == 1:
        await redis_client.expire(rate_key, USERNAME_RATE_WINDOW_SECONDS)
    if current_count > USERNAME_RATE_LIMIT:
        return envelope(
            error=_error(
                "rate_limited",
                "Username change limit reached (3 per day)",
            ),
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    # 3) Claim — DB UNIQUE constraint is the source of truth (Iron Law 17).
    profile = await _get_or_create_profile(db, current_user.id)
    profile.username = normalized
    profile.updated_at = datetime.now(timezone.utc).replace(tzinfo=None)

    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return envelope(
            error=_error("conflict", f"Username '{normalized}' is already taken"),
            status_code=status.HTTP_409_CONFLICT,
        )

    await db.refresh(profile)
    return envelope(data=_serialize_profile(profile))


@router.get("/{username}")
async def get_public_profile(
    username: str,
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    """Public profile lookup. 404 if username is unclaimed or profile is private."""
    lookup = username.strip().lower()

    result = await db.execute(
        select(UserProfile).where(UserProfile.username == lookup)
    )
    profile = result.scalar_one_or_none()

    if profile is None or profile.username is None or not profile.is_public:
        return envelope(
            error=_error("not_found", "Profile not found"),
            status_code=status.HTTP_404_NOT_FOUND,
        )

    # Spec §F11: visiting ``/@{username}`` triggers an on-demand evaluation
    # so a visitor always sees the owner's current badge shelf.
    await award_badges(profile.user_id, db)

    # Aggregate public stats — link count + total clicks across owned links.
    stats_row = await db.execute(
        select(
            func.count(Link.id),
            func.coalesce(func.sum(Link.click_count), 0),
        ).where(Link.user_id == profile.user_id)
    )
    link_count, total_clicks = stats_row.one()

    # Earned badges joined into BadgeSummary shape.
    badge_rows = await db.execute(
        select(
            Badge.slug,
            Badge.name,
            Badge.icon_emoji,
            Badge.description,
            UserBadge.earned_at,
        )
        .join(UserBadge, UserBadge.badge_id == Badge.id)
        .where(UserBadge.user_id == profile.user_id)
        .order_by(UserBadge.earned_at.desc())
    )
    badges = [
        BadgeSummary(
            slug=row.slug,
            name=row.name,
            icon_emoji=row.icon_emoji,
            description=row.description,
            earned_at=row.earned_at,
        )
        for row in badge_rows
    ]

    public_links_rows = (
        await db.execute(
            select(Link)
            .where(Link.user_id == profile.user_id)
            .order_by(Link.click_count.desc())
            .limit(10)
        )
    ).scalars().all()
    public_links = [
        {
            "emoji_code": l.emoji_code,
            "destination_title": l.destination_title,
            "original_url": l.original_url,
            "click_count": int(l.click_count or 0),
        }
        for l in public_links_rows
    ]

    public = PublicProfileRead(
        user_id=profile.user_id,
        username=profile.username,
        display_name=profile.display_name,
        bio=profile.bio,
        avatar_emoji=profile.avatar_emoji,
        stats=ProfileStats(
            link_count=int(link_count or 0),
            total_clicks=int(total_clicks or 0),
        ),
        badges=badges,
        public_links=public_links,
        created_at=profile.created_at,
    )

    return envelope(data=public.model_dump(mode="json"))
