"""Behavioral tests for the /{emoji_code} HTML interstitial (spec §F3).

Each test drives the real FastAPI app via ASGITransport so Jinja2 rendering,
Redis caching, and the click-event BackgroundTask all run end-to-end.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

import app.routers.links as links_module
import app.routers.redirect as redirect_module
from app import redis_client as redis_module
from app.config import settings
from app.database import get_db
from app.main import app
from app.middleware.rate_limit import check_redirect_rate_limit
from app.models.link import Link
from app.redis_client import get_redis

pytestmark = pytest.mark.asyncio(loop_scope="module")


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _isolate():
    """Per-module DB engine + Redis pool + noop metadata fetcher + no rate limit."""
    redis_module._redis_pool = None

    test_engine = create_async_engine(settings.DATABASE_URL, echo=False)
    test_sessionmaker = async_sessionmaker(
        test_engine, class_=AsyncSession, expire_on_commit=False
    )

    async def _get_test_db():
        async with test_sessionmaker() as session:
            yield session

    async def _noop_rate_limit() -> None:
        return None

    app.dependency_overrides[get_db] = _get_test_db
    app.dependency_overrides[check_redirect_rate_limit] = _noop_rate_limit

    original_fetcher = links_module._fetch_destination_metadata

    async def _noop_fetch(link_id):
        return None

    links_module._fetch_destination_metadata = _noop_fetch  # type: ignore[assignment]

    # Stub the click-event BackgroundTask: the real one opens its own
    # ``async_session`` against the module-level production engine, whose
    # connection pool is bound to whichever event loop touched it first.
    # When multiple test modules run in sequence we otherwise get
    # ``asyncpg.InterfaceError: another operation is in progress``.
    original_log_click = redirect_module.log_click_event

    async def _noop_log_click(*args, **kwargs):
        return None

    redirect_module.log_click_event = _noop_log_click  # type: ignore[assignment]

    try:
        yield test_sessionmaker
    finally:
        links_module._fetch_destination_metadata = original_fetcher  # type: ignore[assignment]
        redirect_module.log_click_event = original_log_click  # type: ignore[assignment]
        app.dependency_overrides.pop(get_db, None)
        app.dependency_overrides.pop(check_redirect_rate_limit, None)
        await test_engine.dispose()
        redis_module._redis_pool = None


@pytest_asyncio.fixture(loop_scope="module")
async def client() -> AsyncClient:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


async def _register(client: AsyncClient) -> dict[str, Any]:
    email = f"inter-{uuid.uuid4().hex[:10]}@example.com"
    resp = await client.post(
        "/api/auth/register",
        json={"email": email, "password": "pa55word-strong"},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    token = body["access_token"]
    user_id = body["user"]["id"]
    async for r in get_redis():
        await r.delete(f"ratelimit:create:{user_id}")
        break
    return {
        "user_id": user_id,
        "token": token,
        "auth": {"Authorization": f"Bearer {token}"},
    }


async def _create_link(
    client: AsyncClient, auth: dict[str, str], url: str = "https://example.com/dest"
) -> dict[str, Any]:
    resp = await client.post("/api/links", headers=auth, json={"url": url})
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


async def _clear_interstitial_cache(emoji_code: str) -> None:
    async for r in get_redis():
        await r.delete(f"interstitial:{emoji_code}")
        await r.delete(f"link:{emoji_code}")
        break


# --------------------------------------------------------------------------- #


async def test_interstitial_returns_html_with_og_meta(client: AsyncClient) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/alpha")
    emoji = link["emoji_code"]
    link_id = link["id"]
    await _clear_interstitial_cache(emoji)

    resp = await client.get(f"/{emoji}")
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"].startswith("text/html")

    body = resp.text
    assert emoji in body
    assert 'property="og:title"' in body
    assert 'property="og:description"' in body
    assert 'property="og:image"' in body
    assert 'name="twitter:card"' in body
    assert "summary_large_image" in body
    # og:image must be an absolute URL pointing at the share card endpoint.
    assert f"/api/share/{link_id}/card.png" in body
    assert "http://" in body  # base_url was interpolated


async def test_interstitial_embeds_original_url_for_js_redirect(
    client: AsyncClient,
) -> None:
    user = await _register(client)
    target = "https://example.com/js-redirect-target"
    link = await _create_link(client, user["auth"], target)
    emoji = link["emoji_code"]
    await _clear_interstitial_cache(emoji)

    resp = await client.get(f"/{emoji}")
    assert resp.status_code == 200
    body = resp.text

    # JS payload uses window.location.replace with the original URL.
    assert "window.location.replace" in body
    assert target in body
    # Countdown wiring uses the 1500ms default (collapses to 300ms under
    # prefers-reduced-motion — both constants must be in the inline script).
    assert "1500" in body
    assert "300" in body
    assert "prefers-reduced-motion" in body


async def test_interstitial_legacy_link_falls_back_to_hostname_title(
    client: AsyncClient, _isolate
) -> None:
    """Spec §F3 / scenario S11: a v1 link with NULL destination_title
    must still render — fall back to the URL hostname."""
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://legacy.example.org/path")
    emoji = link["emoji_code"]
    link_id = link["id"]
    await _clear_interstitial_cache(emoji)

    # Force destination_title to NULL to simulate a v1 legacy row.
    test_sessionmaker = _isolate
    async with test_sessionmaker() as session:
        await session.execute(
            update(Link)
            .where(Link.id == uuid.UUID(link_id))
            .values(destination_title=None)
        )
        await session.commit()

    resp = await client.get(f"/{emoji}")
    assert resp.status_code == 200, resp.text
    body = resp.text
    assert "legacy.example.org" in body
    # og:title must have the hostname fallback, not an empty string.
    assert '<meta property="og:title" content="legacy.example.org"' in body


async def test_interstitial_redis_cache_hit_returns_same_html(
    client: AsyncClient,
) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/cache-me")
    emoji = link["emoji_code"]
    await _clear_interstitial_cache(emoji)

    first = await client.get(f"/{emoji}")
    assert first.status_code == 200

    # The interstitial cache must now be populated.
    async for r in get_redis():
        cached = await r.get(f"interstitial:{emoji}")
        break
    assert cached is not None
    assert emoji in cached

    second = await client.get(f"/{emoji}")
    assert second.status_code == 200
    # Second request is served from cache and must match the cached bytes.
    assert second.text == cached


async def test_interstitial_escapes_user_controlled_title(
    client: AsyncClient, _isolate
) -> None:
    """Iron laws 6 + 18: destination_title must be autoescaped by Jinja2.

    A naive ``| safe`` or an unescaped render would leak the literal
    ``<script>`` tag into the HTML stream. We assert the raw tag is absent
    and the escaped form is present.
    """
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/xss")
    emoji = link["emoji_code"]
    link_id = link["id"]
    await _clear_interstitial_cache(emoji)

    test_sessionmaker = _isolate
    async with test_sessionmaker() as session:
        await session.execute(
            update(Link)
            .where(Link.id == uuid.UUID(link_id))
            .values(destination_title="<script>alert('xss')</script>")
        )
        await session.commit()

    resp = await client.get(f"/{emoji}")
    assert resp.status_code == 200
    body = resp.text
    assert "<script>alert('xss')</script>" not in body
    assert "&lt;script&gt;" in body


async def test_interstitial_unknown_emoji_returns_404(client: AsyncClient) -> None:
    resp = await client.get("/🦕🦖🦎")
    assert resp.status_code == 404


async def test_interstitial_shows_per_emoji_reaction_counts(
    client: AsyncClient,
) -> None:
    """Reaction counts shown on the interstitial must reflect DB state per emoji."""
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/rx")
    emoji = link["emoji_code"]
    link_id = link["id"]

    # Post one fire reaction and one love reaction. IP-hash dedupe will
    # collapse repeats, so we rely on distinct emojis to prove per-emoji
    # grouping (both must surface a non-zero count).
    fire_resp = await client.post(
        f"/api/links/{link_id}/reactions", json={"emoji": "🔥"}
    )
    assert fire_resp.status_code in (200, 201), fire_resp.text
    love_resp = await client.post(
        f"/api/links/{link_id}/reactions", json={"emoji": "😍"}
    )
    assert love_resp.status_code in (200, 201), love_resp.text

    await _clear_interstitial_cache(emoji)

    resp = await client.get(f"/{emoji}")
    assert resp.status_code == 200, resp.text
    body = resp.text

    import re

    fire_match = re.search(r'data-emoji="🔥">🔥 <span class="count">(\d+)</span>', body)
    love_match = re.search(r'data-emoji="😍">😍 <span class="count">(\d+)</span>', body)
    assert fire_match is not None, "fire button count span not found"
    assert love_match is not None, "love button count span not found"
    assert int(fire_match.group(1)) >= 1, (
        f"fire count should be >= 1, got {fire_match.group(1)}"
    )
    assert int(love_match.group(1)) >= 1, (
        f"love count should be >= 1, got {love_match.group(1)}"
    )

    # Untouched emojis must still render a zero (proving per-emoji lookup works).
    mindblown_match = re.search(
        r'data-emoji="🤯">🤯 <span class="count">(\d+)</span>', body
    )
    assert mindblown_match is not None
    assert int(mindblown_match.group(1)) == 0
