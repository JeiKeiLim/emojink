"""Behavioral tests for GET /api/links/{emoji_code}/public (spec §F7).

Exercises the real FastAPI app over an in-process ASGI transport so request
parsing, DB access, and envelope serialization run end-to-end. Covers:

1. 200 + full payload when the link exists and the creator profile is public
2. ``creator: null`` when the creator profile has ``is_public=false``
3. Reaction counts reflect real rows in the ``reactions`` table
4. 404 envelope for an unknown emoji_code
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app import redis_client as redis_module
from app.config import settings
from app.database import get_db
from app.main import app
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

pytestmark = pytest.mark.asyncio(loop_scope="module")


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _override_db_and_redis():
    """Give this module its own engine bound to its own event loop.

    The production engine is a module-level singleton that caches connections
    on the first loop that touches it, so we must supply a fresh one or
    cross-module reuse trips "Event loop is closed" on asyncpg.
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


async def _register(client: AsyncClient) -> dict[str, Any]:
    email = f"public-{uuid.uuid4().hex[:10]}@example.com"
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


async def _create_link(
    client: AsyncClient, auth_header: dict[str, str]
) -> dict[str, Any]:
    resp = await client.post(
        "/api/links",
        headers=auth_header,
        json={"url": "https://example.com/article/42"},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def test_public_endpoint_returns_link_and_creator(client: AsyncClient) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth_header"])
    emoji_code = link["emoji_code"]

    # Claim a username so the public creator row has a real attribution.
    username = f"u{uuid.uuid4().hex[:8]}"
    claim = await client.post(
        "/api/profiles/me/username",
        headers=user["auth_header"],
        json={"username": username},
    )
    assert claim.status_code == 200, claim.text

    resp = await client.get(f"/api/links/{emoji_code}/public")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["error"] is None
    data = body["data"]
    assert data["emoji_code"] == emoji_code
    assert data["original_url"] == "https://example.com/article/42"
    assert data["click_count"] == 0
    # Reactions dict exists with all 5 canonical keys, all zero on a fresh link.
    assert set(data["reactions"].keys()) == {"🔥", "😍", "🤯", "💯", "🎯"}
    assert all(n == 0 for n in data["reactions"].values())
    # Creator comes back with username + default avatar emoji.
    assert data["creator"] is not None
    assert data["creator"]["username"] == username
    assert data["creator"]["avatar_emoji"] == "🎉"
    assert data["created_at"] is not None


async def test_public_endpoint_counts_reactions(client: AsyncClient) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth_header"])
    emoji_code = link["emoji_code"]
    link_id = link["id"]

    # Drop this IP's reaction rate-limit bucket so the tests aren't affected
    # by prior modules sharing the same ASGI ip.
    from app.core.ip_hash import hash_ip
    from app.redis_client import get_redis

    async for r in get_redis():
        for candidate in ("testclient", "127.0.0.1", "unknown"):
            await r.delete(f"ratelimit:reaction:{hash_ip(candidate)}")
        break

    # Add a reaction and verify the public endpoint reflects it.
    react = await client.post(
        f"/api/links/{link_id}/reactions",
        json={"emoji": "🔥"},
    )
    assert react.status_code == 200, react.text

    resp = await client.get(f"/api/links/{emoji_code}/public")
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["reactions"]["🔥"] == 1
    # Non-reacted canonical emojis still zero.
    assert data["reactions"]["😍"] == 0


async def test_public_endpoint_hides_private_creator(client: AsyncClient) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth_header"])
    emoji_code = link["emoji_code"]

    # Flip the creator's profile to private.
    patch = await client.patch(
        "/api/profiles/me",
        headers=user["auth_header"],
        json={"is_public": False},
    )
    assert patch.status_code == 200, patch.text

    resp = await client.get(f"/api/links/{emoji_code}/public")
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["creator"] is None
    # The link fields themselves are still returned.
    assert data["emoji_code"] == emoji_code
    assert data["original_url"] == "https://example.com/article/42"


async def test_public_endpoint_returns_404_envelope_for_unknown_code(
    client: AsyncClient,
) -> None:
    resp = await client.get("/api/links/doesnotexist12345/public")
    assert resp.status_code == 404, resp.text
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "not_found"
