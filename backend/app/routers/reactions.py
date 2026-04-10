"""Reactions router (spec §F10).

Public, rate-limited per IP (60/hr) via a Redis INCR counter. Only the five
canonical reaction emojis are accepted; anything else is a 400 ``validation``
error in the ``{data, error}`` envelope. Duplicate reactions (same link +
emoji + ip_hash) are idempotent 200s thanks to the unique index
``ux_reactions_link_emoji_iphash`` on the reactions table.

Iron Laws 15-16: raw client IPs are never persisted — only the SHA-256 of
``ip + JWT_SECRET`` lands in ``reactions.ip_hash`` via
:func:`app.core.ip_hash.hash_ip`.

TODO(job-3): extend /api/trending to surface ``top_reaction_emoji`` and
``top_reaction_count`` per link — out of scope for this job per the retry plan.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

import redis.asyncio as redis
from fastapi import APIRouter, Body, Depends, Request, status
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ip_hash import hash_ip
from app.database import get_db
from app.models.link import Link
from app.models.reaction import Reaction
from app.redis_client import get_redis
from app.schemas.reaction import CANONICAL_REACTION_EMOJIS, ReactionCreate

router = APIRouter(prefix="/api/links", tags=["reactions"])

CANONICAL: frozenset[str] = frozenset(CANONICAL_REACTION_EMOJIS)
REACTION_RATE_LIMIT = 60
REACTION_RATE_WINDOW_SECONDS = 60 * 60


def _envelope(
    data: Any = None,
    error: dict[str, Any] | None = None,
    status_code: int = status.HTTP_200_OK,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"data": data, "error": error},
    )


def _error(code: str, message: str) -> dict[str, Any]:
    return {"code": code, "message": message}


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


@router.post("/{link_id}/reactions")
async def create_reaction(
    link_id: UUID,
    request: Request,
    body: dict[str, Any] = Body(default_factory=dict),
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
) -> JSONResponse:
    try:
        payload = ReactionCreate.model_validate(body)
    except ValidationError as exc:
        first = exc.errors()[0] if exc.errors() else {"msg": "invalid body"}
        return _envelope(
            error=_error("validation", str(first.get("msg", "invalid body"))),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    if payload.emoji not in CANONICAL:
        return _envelope(
            error=_error(
                "validation",
                f"emoji must be one of {', '.join(CANONICAL_REACTION_EMOJIS)}",
            ),
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    ip_hash = hash_ip(_client_ip(request))

    rate_key = f"ratelimit:reaction:{ip_hash}"
    count = await redis_client.incr(rate_key)
    if count == 1:
        await redis_client.expire(rate_key, REACTION_RATE_WINDOW_SECONDS)
    if count > REACTION_RATE_LIMIT:
        return _envelope(
            error=_error(
                "rate_limited",
                f"Rate limit exceeded ({REACTION_RATE_LIMIT}/hr)",
            ),
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        )

    link_result = await db.execute(select(Link.id).where(Link.id == link_id))
    if link_result.scalar_one_or_none() is None:
        return _envelope(
            error=_error("not_found", "Link not found"),
            status_code=status.HTTP_404_NOT_FOUND,
        )

    reaction = Reaction(link_id=link_id, emoji=payload.emoji, ip_hash=ip_hash)
    db.add(reaction)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return _envelope(
            data={
                "link_id": str(link_id),
                "emoji": payload.emoji,
                "deduped": True,
            }
        )

    return _envelope(
        data={
            "link_id": str(link_id),
            "emoji": payload.emoji,
            "deduped": False,
        }
    )


@router.get("/{link_id}/reactions")
async def get_reactions(
    link_id: UUID,
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    link_result = await db.execute(select(Link.id).where(Link.id == link_id))
    if link_result.scalar_one_or_none() is None:
        return _envelope(
            error=_error("not_found", "Link not found"),
            status_code=status.HTTP_404_NOT_FOUND,
        )

    result = await db.execute(
        select(Reaction.emoji, func.count(Reaction.id))
        .where(Reaction.link_id == link_id)
        .group_by(Reaction.emoji)
    )
    counts: dict[str, int] = {emoji: 0 for emoji in CANONICAL_REACTION_EMOJIS}
    for emoji, n in result.all():
        if emoji in counts:
            counts[emoji] = int(n)
    return _envelope(data=counts)
