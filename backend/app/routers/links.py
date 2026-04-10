"""Link CRUD + candidate flow router (spec §F12).

Two ways to create a link:

1. **Candidate flow** — ``POST /api/links/candidate`` → optional
   ``POST /api/links/candidate/{id}/reroll`` (up to 3 times) →
   ``POST /api/links/candidate/{id}/confirm``. The candidate lives in Redis
   for 600s with an incrementing ``reroll_count``; only ``confirm`` writes to
   the ``links`` table. On confirm we also flag ``created_with_max_reroll`` if
   the user burned all three rerolls, and kick off the destination metadata
   fetch as a background task.

2. **Legacy alias** — ``POST /api/links`` with ``{url, expiration?}`` still
   works and returns the old ``LinkResponse`` shape. v1 scripts depend on
   this (harness iron law 22), so we must never break it. Internally it
   reuses the same persistence helper as ``confirm``.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

import redis.asyncio as redis
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    status,
)
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user
from app.database import async_session, get_db
from app.middleware.rate_limit import check_create_rate_limit
from app.models.link import Link
from app.models.reaction import Reaction
from app.models.user import User
from app.models.user_profile import UserProfile
from app.redis_client import get_redis
from app.schemas.links import CreateLinkRequest, LinkListResponse, LinkResponse
from app.schemas.reaction import CANONICAL_REACTION_EMOJIS
from app.services.destination_fetcher import update_link_metadata
from app.services.emoji_generator import generate_emoji_code
from sqlalchemy import func

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/links", tags=["links"])

EXPIRATION_DELTAS = {
    "1h": timedelta(hours=1),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}

MAX_REROLLS = 3
CANDIDATE_TTL_SECONDS = 600


def _candidate_key(candidate_id: str) -> str:
    return f"candidate:{candidate_id}"


def _envelope(
    data: Any = None,
    error: dict[str, Any] | None = None,
    status_code: int = status.HTTP_200_OK,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"data": data, "error": error},
    )


def _error_envelope(code: str, message: str, status_code: int) -> JSONResponse:
    return _envelope(
        data=None,
        error={"code": code, "message": message},
        status_code=status_code,
    )


async def _get_user_preferred_length(
    db: AsyncSession, user_id: UUID
) -> int | None:
    """Look up the user's ``default_emoji_length`` preference if it exists."""
    result = await db.execute(
        select(UserProfile.default_emoji_length).where(
            UserProfile.user_id == user_id
        )
    )
    return result.scalar_one_or_none()


def _compute_expires_at(expiration: str | None) -> datetime | None:
    if not expiration:
        return None
    delta = EXPIRATION_DELTAS.get(expiration)
    if delta is None:
        return None
    return datetime.utcnow() + delta


async def _fetch_destination_metadata(link_id: UUID) -> None:
    """Background-task entrypoint — owns its own DB session.

    Isolated in a module-level function so tests can monkey-patch it to a
    no-op without having to stub out ``httpx``.
    """
    try:
        async with async_session() as session:
            await update_link_metadata(link_id, session)
    except Exception:  # noqa: BLE001 — background, must not raise
        logger.exception("destination metadata fetch failed for %s", link_id)


class PersistLinkError(Exception):
    """Raised when we cannot persist a link even after a collision retry."""


async def _persist_link(
    db: AsyncSession,
    redis_client: redis.Redis,
    user: User,
    url: str,
    emoji_code: str,
    expires_at: datetime | None,
    reroll_count: int,
) -> Link:
    """Insert a new row into ``links`` and populate the redirect cache.

    On a rare emoji-code UNIQUE collision, rollback, regenerate once, and
    retry. If the retry also collides, raise :class:`PersistLinkError` so the
    caller can return a 500 envelope instead of leaking a stack trace.
    """
    attempt_code = emoji_code
    link: Link | None = None
    for attempt in range(2):
        link = Link(
            user_id=user.id,
            emoji_code=attempt_code,
            original_url=url,
            expires_at=expires_at,
            created_with_max_reroll=(reroll_count == MAX_REROLLS),
        )
        db.add(link)
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            if attempt == 0:
                attempt_code = await generate_emoji_code(db)
                continue
            raise PersistLinkError(
                "Could not generate a unique emoji code"
            ) from None
        await db.refresh(link)
        break

    assert link is not None  # loop always assigns or raises
    emoji_code = attempt_code
    cache_key = f"link:{emoji_code}"
    if expires_at is not None:
        ttl_seconds = int((expires_at - datetime.utcnow()).total_seconds())
        if ttl_seconds > 0:
            await redis_client.set(cache_key, link.original_url, ex=ttl_seconds)
    else:
        await redis_client.set(cache_key, link.original_url)

    return link


# --------------------------------------------------------------------------- #
# Candidate flow — §F12
# --------------------------------------------------------------------------- #


@router.post(
    "/candidate",
    dependencies=[Depends(check_create_rate_limit)],
)
async def create_candidate(
    body: CreateLinkRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
) -> JSONResponse:
    preferred_length = await _get_user_preferred_length(db, current_user.id)
    emoji_code = await generate_emoji_code(db, preferred_length=preferred_length)
    candidate_id = str(uuid.uuid4())

    payload = {
        "candidate_id": candidate_id,
        "user_id": str(current_user.id),
        "url": str(body.url),
        "emoji_code": emoji_code,
        "reroll_count": 0,
        "expiration": body.expiration,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    await redis_client.set(
        _candidate_key(candidate_id),
        json.dumps(payload),
        ex=CANDIDATE_TTL_SECONDS,
    )

    return _envelope(
        data={
            "candidate_id": candidate_id,
            "emoji_code": emoji_code,
            "rerolls_remaining": MAX_REROLLS,
        },
        status_code=status.HTTP_201_CREATED,
    )


async def _load_candidate(
    redis_client: redis.Redis, candidate_id: str, user: User
) -> tuple[dict[str, Any], int] | JSONResponse:
    """Load + ownership-check a candidate.

    Returns ``(payload, remaining_ttl)`` on success or an error envelope.
    """
    key = _candidate_key(candidate_id)
    raw = await redis_client.get(key)
    if raw is None:
        return _error_envelope(
            "not_found",
            "Candidate not found or expired",
            status.HTTP_404_NOT_FOUND,
        )
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return _error_envelope(
            "not_found",
            "Candidate payload is corrupt",
            status.HTTP_404_NOT_FOUND,
        )
    if payload.get("user_id") != str(user.id):
        return _error_envelope(
            "not_found",
            "Candidate not found or expired",
            status.HTTP_404_NOT_FOUND,
        )
    remaining_ttl = await redis_client.ttl(key)
    if remaining_ttl is None or remaining_ttl < 0:
        remaining_ttl = CANDIDATE_TTL_SECONDS
    return payload, int(remaining_ttl)


@router.post("/candidate/{candidate_id}/reroll")
async def reroll_candidate(
    candidate_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
) -> JSONResponse:
    # Concurrency guard: a NX lock serializes concurrent rerolls on the same
    # candidate, so two near-simultaneous clicks cannot both read reroll_count=N
    # and both write N+1, which would defeat the 3-cap.
    lock_key = f"candidate:{candidate_id}:lock"
    acquired = await redis_client.set(lock_key, "1", nx=True, ex=5)
    if not acquired:
        return _error_envelope(
            "reroll_in_progress",
            "Another reroll is already in progress for this candidate",
            status.HTTP_409_CONFLICT,
        )

    try:
        loaded = await _load_candidate(redis_client, candidate_id, current_user)
        if isinstance(loaded, JSONResponse):
            return loaded
        payload, remaining_ttl = loaded

        if int(payload.get("reroll_count", 0)) >= MAX_REROLLS:
            return _error_envelope(
                "max_rerolls",
                "No rerolls remaining for this candidate",
                status.HTTP_400_BAD_REQUEST,
            )

        preferred_length = await _get_user_preferred_length(db, current_user.id)
        new_code = await generate_emoji_code(db, preferred_length=preferred_length)
        payload["emoji_code"] = new_code
        payload["reroll_count"] = int(payload.get("reroll_count", 0)) + 1

        await redis_client.set(
            _candidate_key(candidate_id),
            json.dumps(payload),
            ex=max(1, remaining_ttl),
        )

        return _envelope(
            data={
                "candidate_id": candidate_id,
                "emoji_code": new_code,
                "rerolls_remaining": MAX_REROLLS - payload["reroll_count"],
            }
        )
    finally:
        await redis_client.delete(lock_key)


@router.post("/candidate/{candidate_id}/confirm")
async def confirm_candidate(
    candidate_id: str,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
) -> JSONResponse:
    loaded = await _load_candidate(redis_client, candidate_id, current_user)
    if isinstance(loaded, JSONResponse):
        return loaded
    payload, _ = loaded

    expires_at = _compute_expires_at(payload.get("expiration"))
    try:
        link = await _persist_link(
            db=db,
            redis_client=redis_client,
            user=current_user,
            url=payload["url"],
            emoji_code=payload["emoji_code"],
            expires_at=expires_at,
            reroll_count=int(payload.get("reroll_count", 0)),
        )
    except PersistLinkError:
        await redis_client.delete(_candidate_key(candidate_id))
        return _error_envelope(
            "persist_failed",
            "Could not generate a unique emoji code",
            status.HTTP_500_INTERNAL_SERVER_ERROR,
        )
    except Exception:
        # Defect 2: any persist failure must not leave the candidate live
        # for up to 600s so a client retry gets 404 instead of a second
        # persist attempt.
        await redis_client.delete(_candidate_key(candidate_id))
        raise

    await redis_client.delete(_candidate_key(candidate_id))
    background_tasks.add_task(_fetch_destination_metadata, link.id)

    return _envelope(
        data=LinkResponse.model_validate(link).model_dump(mode="json"),
        status_code=status.HTTP_201_CREATED,
    )


# --------------------------------------------------------------------------- #
# Legacy alias — harness iron law 22: v1 scripts must keep working
# --------------------------------------------------------------------------- #


@router.post(
    "",
    response_model=LinkResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(check_create_rate_limit)],
)
async def create_link_legacy(
    body: CreateLinkRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    redis_client: redis.Redis = Depends(get_redis),
) -> Link:
    """LEGACY: one-shot create, no rerolls.

    v1 scripts POST ``{url, expiration?}`` and expect a ``LinkResponse``
    payload. We preserve that contract by calling the same persistence helper
    the candidate-confirm path uses, with ``reroll_count=0``.
    """
    preferred_length = await _get_user_preferred_length(db, current_user.id)
    emoji_code = await generate_emoji_code(db, preferred_length=preferred_length)
    expires_at = _compute_expires_at(body.expiration)

    try:
        link = await _persist_link(
            db=db,
            redis_client=redis_client,
            user=current_user,
            url=str(body.url),
            emoji_code=emoji_code,
            expires_at=expires_at,
            reroll_count=0,
        )
    except PersistLinkError as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail={
                "code": "persist_failed",
                "message": "Could not generate a unique emoji code",
            },
        ) from exc
    background_tasks.add_task(_fetch_destination_metadata, link.id)
    return link


# --------------------------------------------------------------------------- #
# Existing list / delete endpoints (unchanged behavior)
# --------------------------------------------------------------------------- #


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


@router.get("/{emoji_code}/public")
async def get_public_link(
    emoji_code: str,
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    """Public link detail endpoint (spec §F7).

    No auth. Returns display-safe fields only: emoji, original URL, destination
    preview, click count, reaction counts, creator row (or null when the
    owner's profile has ``is_public=false``), and ``created_at``.
    """
    result = await db.execute(
        select(Link).where(Link.emoji_code == emoji_code)
    )
    link = result.scalar_one_or_none()
    if link is None:
        return _error_envelope(
            "not_found", "Link not found", status.HTTP_404_NOT_FOUND
        )
    if link.expires_at is not None and link.expires_at <= datetime.utcnow():
        return _error_envelope(
            "not_found", "Link not found", status.HTTP_404_NOT_FOUND
        )

    reaction_rows = await db.execute(
        select(Reaction.emoji, func.count(Reaction.id))
        .where(Reaction.link_id == link.id)
        .group_by(Reaction.emoji)
    )
    reactions: dict[str, int] = {e: 0 for e in CANONICAL_REACTION_EMOJIS}
    for emoji, count in reaction_rows.all():
        if emoji in reactions:
            reactions[emoji] = int(count)

    profile_row = await db.execute(
        select(
            UserProfile.username,
            UserProfile.display_name,
            UserProfile.avatar_emoji,
            UserProfile.is_public,
        ).where(UserProfile.user_id == link.user_id)
    )
    profile = profile_row.first()
    creator: dict[str, Any] | None
    if profile is None or not profile.is_public:
        creator = None
    else:
        creator = {
            "username": profile.username,
            "display_name": profile.display_name,
            "avatar_emoji": profile.avatar_emoji,
        }

    return _envelope(
        data={
            "id": str(link.id),
            "emoji_code": link.emoji_code,
            "original_url": link.original_url,
            "destination_title": link.destination_title,
            "destination_og_image": link.destination_og_image,
            "click_count": link.click_count,
            "reactions": reactions,
            "creator": creator,
            "created_at": link.created_at.isoformat() if link.created_at else None,
        }
    )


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

    await redis_client.delete(f"link:{link.emoji_code}")

    await db.delete(link)
    await db.commit()
