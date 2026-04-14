"""Badge endpoints (spec §F11).

- ``GET /api/users/{user_id}/badges`` — public view of earned + locked badges
  with progress (``current``/``threshold``).  On every call we trigger an
  on-demand evaluation so the list is fresh the moment the user (or a
  visitor) asks for it; the evaluator is idempotent.

Envelope: responses share the ``{"data": ..., "error": ...}`` shape that the
rest of the v2 API uses.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional
from uuid import UUID

import redis.asyncio as redis
from fastapi import APIRouter, BackgroundTasks, Depends, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.user import User
from app.models.user_profile import UserProfile
from app.redis_client import get_redis
from app.schemas.badge import BadgeCollection, EarnedBadge, LockedBadge
from app.services.badge_evaluator import (
    BadgeProgress,
    _load_badges,
    _load_earned_at_map,
    _load_stats,
    collect_progress,
    persist_new_badges_in_background,
)

router = APIRouter(prefix="/api/users", tags=["badges"])

BADGE_RATE_LIMIT = 30
BADGE_RATE_WINDOW_SECONDS = 60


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


@router.get("/{user_id}/badges")
async def get_user_badges(
    user_id: UUID,
    background_tasks: BackgroundTasks,
    request: Request,
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
) -> JSONResponse:
    """Return ``{data: {earned, locked}}`` for a user.

    404 if the user does not exist or has a private profile. The handler
    is read-only: it runs the pure evaluator over a single snapshot of
    DB state and builds the response from in-memory data.  Any newly
    qualifying rows that still need to be written to ``user_badges`` are
    persisted by a ``BackgroundTask`` scheduled *after* the response, so
    repeated GETs cannot amplify into a write-amplification DoS.
    """
    # Rate-limit first: 30/min/IP on Redis. The background persistence step
    # still fires on every hit, so without this an attacker could cheaply
    # amplify reads into writes.
    client_ip = request.client.host if request.client else "unknown"
    rate_key = f"ratelimit:badges:{client_ip}"
    count = await redis_client.incr(rate_key)
    if count == 1:
        await redis_client.expire(rate_key, BADGE_RATE_WINDOW_SECONDS)
    if count > BADGE_RATE_LIMIT:
        return _envelope(
            error=_error(
                "rate_limited",
                f"Rate limit exceeded ({BADGE_RATE_LIMIT}/min)",
            ),
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    # Visibility gate first: a private profile hides its badges.
    # One JOIN fetches both the User row and the (optional) UserProfile so
    # we don't pay two round-trips. Then three more loads feed the
    # evaluator, which is why every helper below accepts pre-loaded state
    # instead of re-querying internally.
    gate_row = (
        await db.execute(
            select(User, UserProfile)
            .outerjoin(UserProfile, UserProfile.user_id == User.id)
            .where(User.id == user_id)
        )
    ).first()
    user = gate_row[0] if gate_row else None
    profile = gate_row[1] if gate_row else None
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

    # Hoisted evaluator state — loaded exactly once per request.
    stats = await _load_stats(user_id, db)
    all_badges = await _load_badges(db)
    earned_at_map = await _load_earned_at_map(user_id, db)
    earned_slugs = {b.slug for b in all_badges if b.id in earned_at_map}

    # Compute progress off the pre-loaded snapshot — no extra queries.
    earned, locked = await collect_progress(
        user_id,
        db,
        stats=stats,
        all_badges=all_badges,
        earned_slugs=earned_slugs,
    )

    now_iso = datetime.now(timezone.utc).replace(tzinfo=None).isoformat()
    slug_to_earned_at_iso = {
        b.slug: earned_at_map[b.id].isoformat()
        for b in all_badges
        if b.id in earned_at_map
    }

    earned_payload: list[dict[str, Any]] = []
    has_pending_writes = False
    for row in earned:
        item = _serialize_earned(row)
        if row.badge.slug in slug_to_earned_at_iso:
            item["earned_at"] = slug_to_earned_at_iso[row.badge.slug]
        else:
            # Qualified against current stats but not yet in user_badges.
            # The background task scheduled below will persist it; the
            # response already reflects the freshly-earned state so the
            # client never needs a second round trip.
            item["earned_at"] = now_iso
            has_pending_writes = True
        earned_payload.append(item)

    locked_payload = [_serialize_locked(row) for row in locked]

    # Schedule the persistence step to run *after* the response is sent.
    # We route the insert through whichever sessionmaker the app is wired
    # to today — tests inject a loop-scoped sessionmaker via
    # ``app.state.test_sessionmaker``; production falls back to the
    # default ``async_session`` exposed by ``app.database``.
    if has_pending_writes:
        from app.database import async_session as default_sessionmaker

        sessionmaker = (
            getattr(request.app.state, "test_sessionmaker", None)
            or default_sessionmaker
        )
        background_tasks.add_task(
            persist_new_badges_in_background, user_id, sessionmaker
        )

    collection = BadgeCollection(
        earned=earned_payload,  # type: ignore[arg-type]
        locked=locked_payload,  # type: ignore[arg-type]
    )
    return _envelope(data=collection.model_dump(mode="json"))
