"""Behavioral tests for the Reactions API (spec §F10).

Covers the observable contract of the two endpoints in
``app.routers.reactions``:

- ``POST /api/links/{link_id}/reactions``
- ``GET  /api/links/{link_id}/reactions``

Tests exercise the real FastAPI app via an in-process ASGI transport, so the
Postgres unique constraint, Redis rate limiter, and envelope serialization all
run end-to-end. Each test clears the rate-limit key before running because
every ASGI request shares the same ``request.client.host`` (and therefore the
same ip_hash bucket).
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import insert
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import settings
from app.core.ip_hash import hash_ip
from app.database import get_db
from app.main import app
from app.models.link import Link
from app import redis_client as redis_module
from app.redis_client import get_redis

pytestmark = pytest.mark.asyncio(loop_scope="module")


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _override_db_and_redis():
    """Isolate this module from earlier modules' event loops.

    The production SQLAlchemy engine and redis pool are module-level
    singletons: they cache connections on the *first* loop that touches
    them, and pytest-asyncio gives each module its own loop. Without this
    override, running test_reactions.py after test_profiles.py trips
    "Event loop is closed" on redis and asyncpg connection reuse.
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
    try:
        yield
    finally:
        app.dependency_overrides.pop(get_db, None)
        await test_engine.dispose()
        redis_module._redis_pool = None


@pytest_asyncio.fixture(loop_scope="module")
async def client() -> AsyncClient:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _reset_reaction_rate_limit():
    """Drop the rate-limit bucket keyed on the shared ASGI testclient ip_hash.

    Every test uses the same ``request.client.host`` under ASGITransport, so
    without this reset the 60/hr cap leaks between tests on repeated runs.
    """
    async for r in get_redis():
        # Cover both the real ASGI client value and common fallbacks.
        for candidate in ("testclient", "127.0.0.1", "unknown"):
            await r.delete(f"ratelimit:reaction:{hash_ip(candidate)}")
        break
    yield


async def _register(client: AsyncClient) -> dict[str, Any]:
    email = f"rxn-{uuid.uuid4().hex[:10]}@example.com"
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


async def _create_link(client: AsyncClient, auth_header: dict[str, str]) -> str:
    resp = await client.post(
        "/api/links",
        headers=auth_header,
        json={"url": "https://example.com"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


# --------------------------------------------------------------------------- #


async def test_post_canonical_emoji_creates_reaction(client: AsyncClient) -> None:
    user = await _register(client)
    link_id = await _create_link(client, user["auth_header"])

    post = await client.post(
        f"/api/links/{link_id}/reactions",
        json={"emoji": "🔥"},
    )
    assert post.status_code == 200, post.text
    body = post.json()
    assert body["error"] is None
    assert body["data"]["emoji"] == "🔥"
    assert body["data"]["deduped"] is False

    get_resp = await client.get(f"/api/links/{link_id}/reactions")
    assert get_resp.status_code == 200
    counts = get_resp.json()["data"]
    assert counts["🔥"] == 1


async def test_post_non_canonical_emoji_returns_400(client: AsyncClient) -> None:
    user = await _register(client)
    link_id = await _create_link(client, user["auth_header"])

    resp = await client.post(
        f"/api/links/{link_id}/reactions",
        json={"emoji": "🍕"},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "validation"


async def test_duplicate_reaction_is_idempotent(client: AsyncClient) -> None:
    user = await _register(client)
    link_id = await _create_link(client, user["auth_header"])

    first = await client.post(
        f"/api/links/{link_id}/reactions",
        json={"emoji": "😍"},
    )
    assert first.status_code == 200, first.text
    assert first.json()["data"]["deduped"] is False

    second = await client.post(
        f"/api/links/{link_id}/reactions",
        json={"emoji": "😍"},
    )
    assert second.status_code == 200, second.text
    assert second.json()["data"]["deduped"] is True

    get_resp = await client.get(f"/api/links/{link_id}/reactions")
    counts = get_resp.json()["data"]
    assert counts["😍"] == 1


async def test_rate_limit_60_per_hour_returns_429(client: AsyncClient) -> None:
    user = await _register(client)
    seed_link_id = await _create_link(client, user["auth_header"])
    owner_uuid = uuid.UUID(user["user_id"])

    # Directly insert 60 additional links so this test doesn't trip the
    # 50-links/hr creation rate limit on the /api/links endpoint. Use a fresh
    # engine bound to the running event loop — the production singleton engine
    # caches connections bound to earlier test loops and raises "Event loop is
    # closed" when reused across test modules.
    link_ids: list[str] = [seed_link_id]
    test_engine = create_async_engine(settings.DATABASE_URL, echo=False)
    test_sessionmaker = async_sessionmaker(
        test_engine, class_=AsyncSession, expire_on_commit=False
    )
    try:
        async with test_sessionmaker() as db:
            for _ in range(60):
                lid = uuid.uuid4()
                emoji_code = "rx" + uuid.uuid4().hex[:14]
                await db.execute(
                    insert(Link).values(
                        id=lid,
                        user_id=owner_uuid,
                        emoji_code=emoji_code,
                        original_url="https://example.com",
                        click_count=0,
                    )
                )
                link_ids.append(str(lid))
            await db.commit()
    finally:
        await test_engine.dispose()

    # 60 allowed, then the 61st must be rate-limited.
    for i in range(60):
        resp = await client.post(
            f"/api/links/{link_ids[i]}/reactions",
            json={"emoji": "🔥"},
        )
        assert resp.status_code == 200, (i, resp.text)

    blocked = await client.post(
        f"/api/links/{link_ids[60]}/reactions",
        json={"emoji": "🔥"},
    )
    assert blocked.status_code == 429, blocked.text
    assert blocked.json()["error"]["code"] == "rate_limited"


async def test_unknown_link_returns_404(client: AsyncClient) -> None:
    bogus = uuid.uuid4()
    resp = await client.post(
        f"/api/links/{bogus}/reactions",
        json={"emoji": "🔥"},
    )
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "not_found"


async def test_get_reactions_includes_all_canonical_emojis_with_zeros(
    client: AsyncClient,
) -> None:
    user = await _register(client)
    link_id = await _create_link(client, user["auth_header"])

    resp = await client.get(f"/api/links/{link_id}/reactions")
    assert resp.status_code == 200
    counts = resp.json()["data"]
    assert counts == {"🔥": 0, "😍": 0, "🤯": 0, "💯": 0, "🎯": 0}
