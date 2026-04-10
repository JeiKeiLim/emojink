"""Badge endpoints (spec §F11).

- ``GET /api/users/{user_id}/badges`` — public view of earned + locked badges
  with progress (``current``/``threshold``).  On every call we trigger an
  on-demand evaluation so the list is fresh the moment the user (or a
  visitor) asks for it; the evaluator is idempotent.

Envelope: responses share the ``{"data": ..., "error": ...}`` shape that the
rest of the v2 API uses.
"""
from __future__ import annotations

from typing import Any, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.models.user_profile import UserProfile
from app.schemas.badge import BadgeCollection, EarnedBadge, LockedBadge
from app.services.badge_evaluator import (
    BadgeProgress,
    award_badges,
    collect_progress,
)

router = APIRouter(prefix="/api/users", tags=["badges"])


def _envelope(
    data: Any = None,
    error: Optional[dict[str, Any]] = None,
    status_code: int = status.HTTP_200_OK,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"data": data, "error": error},
    )


def _error(code: str, message: str) -> dict[str, Any]:
    return {"code": code, "message": message}


def _serialize_earned(row: BadgeProgress) -> dict[str, Any]:
    # earned_at is not read from the join here to keep the helper cheap —
    # the profile_last_earned map below fills it in when available.
    return EarnedBadge(
        slug=row.badge.slug,
        name=row.badge.name,
        icon_emoji=row.badge.icon_emoji,
        description=row.badge.description,
        criteria_type=row.badge.criteria_type,
        threshold=row.badge.threshold,
        earned_at=row.badge.created_at,  # replaced below when we have earned_at
    ).model_dump(mode="json")


def _serialize_locked(row: BadgeProgress) -> dict[str, Any]:
    # Clamp progress_percent to 0..99 — a locked badge can never be 100%.
    pct = 0
    if row.badge.threshold > 0:
        pct = int(min(99, (row.current * 100) // row.badge.threshold))
    return LockedBadge(
        slug=row.badge.slug,
        name=row.badge.name,
        icon_emoji=row.badge.icon_emoji,
        description=row.badge.description,
        criteria_type=row.badge.criteria_type,
        threshold=row.badge.threshold,
        progress_current=row.current,
        progress_percent=pct,
    ).model_dump(mode="json")


async def _resolve_earned_at(
    user_id: UUID, db: AsyncSession
) -> dict[str, str]:
    """Fetch the ``earned_at`` timestamp for every already-awarded badge."""
    from app.models.badge import Badge
    from app.models.user_badge import UserBadge

    rows = (
        await db.execute(
            select(Badge.slug, UserBadge.earned_at)
            .join(UserBadge, UserBadge.badge_id == Badge.id)
            .where(UserBadge.user_id == user_id)
        )
    ).all()
    return {slug: earned_at.isoformat() for slug, earned_at in rows}


@router.get("/{user_id}/badges")
async def get_user_badges(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    """Return ``{data: {earned, locked}}`` for a user.

    404 if the user has no public profile (private or missing). Triggers
    on-demand badge evaluation before building the response so clicking
    through to a profile page always reflects the latest DB state.
    """
    # Visibility gate first: a private profile hides its badges.
    profile = (
        await db.execute(
            select(UserProfile).where(UserProfile.user_id == user_id)
        )
    ).scalar_one_or_none()
    user = (
        await db.execute(select(User).where(User.id == user_id))
    ).scalar_one_or_none()
    if user is None:
        return _envelope(
            error=_error("not_found", "User not found"),
            status_code=status.HTTP_404_NOT_FOUND,
        )
    if profile is not None and not profile.is_public:
        return _envelope(
            error=_error("not_found", "User not found"),
            status_code=status.HTTP_404_NOT_FOUND,
        )

    # On-demand evaluation.
    await award_badges(user_id, db)

    earned, locked = await collect_progress(user_id, db)
    earned_at_map = await _resolve_earned_at(user_id, db)

    earned_payload = []
    for row in earned:
        item = _serialize_earned(row)
        if row.badge.slug in earned_at_map:
            item["earned_at"] = earned_at_map[row.badge.slug]
        earned_payload.append(item)

    locked_payload = [_serialize_locked(row) for row in locked]

    collection = BadgeCollection(
        earned=earned_payload,  # type: ignore[arg-type]
        locked=locked_payload,  # type: ignore[arg-type]
    )
    return _envelope(data=collection.model_dump(mode="json"))
