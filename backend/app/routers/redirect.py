"""Redirect engine (spec §F3).

GET /{emoji_code} returns a Jinja2-rendered HTML interstitial with OG meta
tags, a 1.5s JS countdown, and five reaction buttons. The rendered HTML is
cached in Redis (key ``interstitial:{emoji}``) for 60s so bursts of traffic
don't hammer Postgres or Jinja. The v1 Redis URL cache (``link:{emoji}``)
is still honored as a fast path for legacy entries.

Iron Laws:
- 5  Click events are logged asynchronously via BackgroundTask.
- 6  All user-controlled fields (destination_title, original_url, emoji_code)
     are rendered through Jinja2's default autoescape. Never use ``| safe``.
- 18 Autoescape stays on; no ``| safe`` anywhere in interstitial.html.
- 21 The template's JS honors ``prefers-reduced-motion`` and collapses the
     countdown to 300ms.
"""

from __future__ import annotations

from datetime import datetime, timezone
from urllib.parse import unquote, urlparse

import redis.asyncio as redis
from fastapi import APIRouter, BackgroundTasks, Depends, Request
from fastapi.responses import HTMLResponse, JSONResponse
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.middleware.rate_limit import check_redirect_rate_limit
from app.models.link import Link
from app.models.reaction import Reaction
from app.models.user_profile import UserProfile
from app.redis_client import get_redis
from app.services.analytics import log_click_event
from app.templating import templates

router = APIRouter(tags=["redirect"])

INTERSTITIAL_CACHE_TTL_SECONDS = 60


def _extract_request_info(
    request: Request,
) -> tuple[str | None, str | None, str | None]:
    """Extract IP, user-agent, referrer from request before it goes out of scope."""
    return (
        request.client.host if request.client else None,
        request.headers.get("user-agent"),
        request.headers.get("referer"),
    )


def _hostname_of(url: str) -> str:
    try:
        host = urlparse(url).hostname
    except ValueError:
        host = None
    return host or url


def _absolute_card_url(request: Request, link_id: str) -> str:
    base = str(request.base_url).rstrip("/")
    return f"{base}/api/share/{link_id}/card.png"


async def _render_interstitial(
    request: Request,
    link: Link,
    db: AsyncSession,
) -> str:
    destination_title = link.destination_title or _hostname_of(link.original_url)
    destination_host = _hostname_of(link.original_url)

    reaction_total_row = await db.execute(
        select(func.count(Reaction.id)).where(Reaction.link_id == link.id)
    )
    reaction_total = int(reaction_total_row.scalar() or 0)

    rc_rows = (
        await db.execute(
            select(Reaction.emoji, func.count(Reaction.id))
            .where(Reaction.link_id == link.id)
            .group_by(Reaction.emoji)
        )
    ).all()
    reaction_counts: dict[str, int] = {emoji: int(count) for emoji, count in rc_rows}
    for e in ("🔥", "😍", "🤯", "💯", "🎯"):
        reaction_counts.setdefault(e, 0)

    creator_display = "@anon"
    profile_row = await db.execute(
        select(UserProfile.username, UserProfile.display_name).where(
            UserProfile.user_id == link.user_id
        )
    )
    profile = profile_row.first()
    if profile is not None:
        username, display_name = profile
        if username:
            creator_display = f"@{username}"
        elif display_name:
            creator_display = display_name

    context = {
        "request": request,
        "link_id": str(link.id),
        "emoji_code": link.emoji_code,
        "original_url": link.original_url,
        "destination_title": destination_title,
        "destination_host": destination_host,
        "click_count": int(link.click_count or 0),
        "reaction_total": reaction_total,
        "reaction_counts": reaction_counts,
        "creator_display": creator_display,
        "og_image_url": _absolute_card_url(request, str(link.id)),
    }
    template = templates.get_template("interstitial.html")
    return template.render(context)


async def _load_link(
    db: AsyncSession,
    redis_client: redis.Redis,
    emoji_code: str,
) -> Link | None:
    result = await db.execute(select(Link).where(Link.emoji_code == emoji_code))
    link = result.scalar_one_or_none()
    if link is not None:
        return link

    # v1 Redis fast path: ``link:{emoji}`` stored just the original_url.
    # Without a DB row we can't render the info-row or reactions, so treat
    # as a miss — the interstitial requires a link row.
    return None


@router.get("/{emoji_code:path}", dependencies=[Depends(check_redirect_rate_limit)])
async def redirect_to_url(
    emoji_code: str,
    request: Request,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    redis_client: redis.Redis = Depends(get_redis),
):
    emoji_code = unquote(emoji_code)

    if not emoji_code or emoji_code.startswith("_next"):
        return JSONResponse(status_code=404, content={"detail": "Not found"})

    interstitial_key = f"interstitial:{emoji_code}"

    ip_address, user_agent, referrer = _extract_request_info(request)

    cached_html = await redis_client.get(interstitial_key)
    if cached_html:
        # Still need the link row for expiration check + click analytics.
        result = await db.execute(select(Link).where(Link.emoji_code == emoji_code))
        link = result.scalar_one_or_none()
        if link is None:
            await redis_client.delete(interstitial_key)
            return JSONResponse(status_code=404, content={"detail": "Link not found"})

        if link.expires_at and link.expires_at.replace(
            tzinfo=timezone.utc
        ) < datetime.now(timezone.utc):
            await redis_client.delete(interstitial_key)
            return JSONResponse(status_code=410, content={"detail": "Link expired"})

        await db.execute(
            update(Link)
            .where(Link.id == link.id)
            .values(click_count=Link.click_count + 1)
        )
        await db.commit()

        background_tasks.add_task(
            log_click_event, link.id, ip_address, user_agent, referrer
        )
        return HTMLResponse(content=cached_html, status_code=200)

    link = await _load_link(db, redis_client, emoji_code)
    if link is None:
        return JSONResponse(status_code=404, content={"detail": "Link not found"})

    if link.expires_at and link.expires_at.replace(tzinfo=timezone.utc) < datetime.now(
        timezone.utc
    ):
        return JSONResponse(status_code=410, content={"detail": "Link expired"})

    html = await _render_interstitial(request, link, db)

    await redis_client.set(interstitial_key, html, ex=INTERSTITIAL_CACHE_TTL_SECONDS)
    # Preserve the v1 URL cache for any legacy consumer that still reads it.
    await redis_client.set(
        f"link:{emoji_code}", link.original_url, ex=INTERSTITIAL_CACHE_TTL_SECONDS
    )

    await db.execute(
        update(Link).where(Link.id == link.id).values(click_count=Link.click_count + 1)
    )
    await db.commit()

    background_tasks.add_task(
        log_click_event, link.id, ip_address, user_agent, referrer
    )

    return HTMLResponse(content=html, status_code=200)
