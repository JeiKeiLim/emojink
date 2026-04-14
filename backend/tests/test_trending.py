"""Behavioral tests for GET /api/trending (spec §F13).

Covers the F13 additions shipped in repair-1:

1. Each trending item surfaces the single most-used reaction emoji on the
   link plus its count.
2. Links with zero reactions return ``top_reaction_emoji=None`` and
   ``top_reaction_count=0`` rather than crashing.
3. The handler reads from the bumped cache key ``trending:top20:v2`` so a
   stale v1 cache cannot leak into the response.

Uses the same per-module engine + dependency-override pattern as
``test_public_link.py`` so the module gets its own event loop and does not
trip the pre-existing cross-module event-loop reuse issue.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from sqlalchemy import update

from app import redis_client as redis_module
from app.config import settings
from app.database import get_db
from app.main import app
from app.models.link import Link
from app.redis_client import get_redis
from app.routers.trending import TRENDING_CACHE_KEY

pytestmark = pytest.mark.asyncio(loop_scope="module")

V1_CACHE_KEY = "trending:top20"


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _override_db_and_redis():
    """Give this module its own engine + sessionmaker bound to its loop.

    Production has module-level singletons for the async engine and the
    redis pool; both cache connections on the first loop that touches
    them. Without this override, a later module sharing the singleton
    trips "Event loop is closed" on asyncpg/redis.
    """
    redis_module._redis_pool = None

    test_engine = create_async_engine(settings.DATABASE_URL, echo=False)
    test_sessionmaker = async_sessionmaker(
        test_engine, class_=AsyncSession, expire_on_commit=False
    )

    async def _get_test_db():
        async with test_sessionmaker() as session:
            yield session

    app.dependency_overrides[get_db] = _get_test_db
    # Stash the sessionmaker on the module so helpers can write directly.
    _override_db_and_redis.sessionmaker = test_sessionmaker  # type: ignore[attr-defined]
    try:
        yield
    finally:
        app.dependency_overrides.pop(get_db, None)
        _override_db_and_redis.sessionmaker = None  # type: ignore[attr-defined]
        await test_engine.dispose()
        redis_module._redis_pool = None


async def _bump_click_count(link_id: str, click_count: int) -> None:
    """Push a freshly-created link to the top of the trending board.

    The shared test DB carries leftover links from earlier modules. Without
    this bump our zero-click test links sort outside the top-20 cutoff.
    """
    sm = _override_db_and_redis.sessionmaker  # type: ignore[attr-defined]
    async with sm() as session:
        await session.execute(
            update(Link)
            .where(Link.id == uuid.UUID(link_id))
            .values(click_count=click_count)
        )
        await session.commit()


async def _clear_trending_cache() -> None:
    async for r in get_redis():
        await r.delete(TRENDING_CACHE_KEY)
        await r.delete(V1_CACHE_KEY)
        break


def _make_client(ip: str = "127.0.0.1", port: int = 50000) -> AsyncClient:
    """Build an AsyncClient whose ASGI request.client.host is ``ip``.

    Needed so reactions from multiple "clients" get distinct ip_hashes
    and the (link, emoji, ip_hash) unique index does NOT dedupe them.
    """
    transport = ASGITransport(app=app, client=(ip, port))
    return AsyncClient(transport=transport, base_url="http://testserver")


@pytest_asyncio.fixture(loop_scope="module")
async def client() -> AsyncClient:
    async with _make_client() as ac:
        yield ac


async def _register(client: AsyncClient) -> dict[str, Any]:
    email = f"trend-{uuid.uuid4().hex[:10]}@example.com"
    resp = await client.post(
        "/api/auth/register",
        json={"email": email, "password": "pa55word-strong"},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    return {
        "token": body["access_token"],
        "user_id": body["user"]["id"],
        "auth_header": {"Authorization": f"Bearer {body['access_token']}"},
    }


async def _create_link_via_candidate(
    client: AsyncClient, auth_header: dict[str, str], url: str
) -> dict[str, Any]:
    """POST /api/links/candidate → /confirm and return the link payload."""
    cand = await client.post(
        "/api/links/candidate",
        headers=auth_header,
        json={"url": url},
    )
    assert cand.status_code == 201, cand.text
    candidate_id = cand.json()["data"]["candidate_id"]

    confirm = await client.post(
        f"/api/links/candidate/{candidate_id}/confirm",
        headers=auth_header,
    )
    assert confirm.status_code == 201, confirm.text
    return confirm.json()["data"]


async def _react(emoji_code_id: str, emoji: str, ip: str) -> None:
    """POST a reaction from a synthetic client address so the dedup unique
    index (link, emoji, ip_hash) does not collapse distinct rows."""
    async with _make_client(ip=ip) as c:
        resp = await c.post(
            f"/api/links/{emoji_code_id}/reactions",
            json={"emoji": emoji},
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["error"] is None, body
        assert body["data"]["deduped"] is False, (emoji, ip, body)


def _find(items: list[dict[str, Any]], code: str) -> dict[str, Any]:
    for item in items:
        if item["emoji_code"] == code:
            return item
    raise AssertionError(
        f"emoji_code {code!r} not found in trending items: "
        f"{[i['emoji_code'] for i in items]}"
    )


async def test_trending_returns_top_reaction_per_link(client: AsyncClient) -> None:
    user_a = await _register(client)
    user_b = await _register(client)

    link_a = await _create_link_via_candidate(
        client, user_a["auth_header"], "https://example.com/trend-a"
    )
    link_b = await _create_link_via_candidate(
        client, user_b["auth_header"], "https://example.com/trend-b"
    )
    # Force the new links above leftover zero-click rows from earlier modules.
    await _bump_click_count(link_a["id"], 1_000_000)
    await _bump_click_count(link_b["id"], 999_999)

    # Link A: 3× 🔥, 1× 😍 — 🔥 must win with count 3.
    await _react(link_a["id"], "🔥", "10.0.0.1")
    await _react(link_a["id"], "🔥", "10.0.0.2")
    await _react(link_a["id"], "🔥", "10.0.0.3")
    await _react(link_a["id"], "😍", "10.0.0.4")

    # Link B: 2× 💯, 1× 🎯 — 💯 must win with count 2.
    await _react(link_b["id"], "💯", "10.0.1.1")
    await _react(link_b["id"], "💯", "10.0.1.2")
    await _react(link_b["id"], "🎯", "10.0.1.3")

    await _clear_trending_cache()
    resp = await client.get("/api/trending")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    # /api/trending is not wrapped in the {data,error} envelope — it returns
    # TrendingListResponse directly.
    assert "items" in body, body
    items = body["items"]

    item_a = _find(items, link_a["emoji_code"])
    item_b = _find(items, link_b["emoji_code"])

    # Every item MUST expose both F13 fields (not just the two we created).
    for item in items:
        assert "top_reaction_emoji" in item, item
        assert "top_reaction_count" in item, item

    assert item_a["top_reaction_emoji"] == "🔥"
    assert item_a["top_reaction_count"] == 3
    assert item_b["top_reaction_emoji"] == "💯"
    assert item_b["top_reaction_count"] == 2


async def test_trending_returns_null_top_reaction_when_no_reactions(
    client: AsyncClient,
) -> None:
    user = await _register(client)
    link = await _create_link_via_candidate(
        client, user["auth_header"], "https://example.com/trend-empty"
    )
    await _bump_click_count(link["id"], 1_000_001)

    await _clear_trending_cache()
    resp = await client.get("/api/trending")
    assert resp.status_code == 200, resp.text
    items = resp.json()["items"]

    item = _find(items, link["emoji_code"])
    assert item["top_reaction_emoji"] is None
    assert item["top_reaction_count"] == 0


async def test_trending_cache_key_v2_isolates_from_v1(client: AsyncClient) -> None:
    user = await _register(client)
    link = await _create_link_via_candidate(
        client, user["auth_header"], "https://example.com/trend-cache"
    )
    await _bump_click_count(link["id"], 1_000_002)

    stale_payload = json.dumps(
        [
            {
                "emoji_code": "stalev1bogus",
                "click_count": 99999,
                "created_at": "2020-01-01T00:00:00+00:00",
                "top_reaction_emoji": None,
                "top_reaction_count": 0,
            }
        ]
    )

    # Seed the OLD v1 key and make sure v2 is empty so we know the next
    # GET /api/trending must go to the DB (and write to v2).
    async for r in get_redis():
        await r.delete(TRENDING_CACHE_KEY)
        await r.set(V1_CACHE_KEY, stale_payload)
        break

    resp = await client.get("/api/trending")
    assert resp.status_code == 200, resp.text
    items = resp.json()["items"]

    # Stale v1 garbage must NOT surface — the handler reads v2 only.
    assert all(i["emoji_code"] != "stalev1bogus" for i in items), items

    # And the link we actually created is present (DB path was taken).
    _find(items, link["emoji_code"])

    # v2 cache must now be populated with the new schema including the
    # F13 reaction fields.
    async for r in get_redis():
        cached_raw = await r.get(TRENDING_CACHE_KEY)
        assert cached_raw is not None, "v2 cache key was not populated after GET"
        cached = json.loads(cached_raw)
        assert isinstance(cached, list) and len(cached) >= 1, cached
        for entry in cached:
            assert "top_reaction_emoji" in entry, entry
            assert "top_reaction_count" in entry, entry
        break
