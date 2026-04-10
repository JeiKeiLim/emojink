"""Behavioral tests for candidate/reroll/confirm flow (spec §F12)."""
from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

import app.routers.links as links_module
from app import redis_client as redis_module
from app.config import settings
from app.database import get_db
from app.main import app
from app.redis_client import get_redis

pytestmark = pytest.mark.asyncio(loop_scope="module")


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _isolate():
    """Per-module DB engine + Redis pool + noop metadata fetcher."""
    redis_module._redis_pool = None

    test_engine = create_async_engine(settings.DATABASE_URL, echo=False)
    test_sessionmaker = async_sessionmaker(
        test_engine, class_=AsyncSession, expire_on_commit=False
    )

    async def _get_test_db():
        async with test_sessionmaker() as session:
            yield session

    app.dependency_overrides[get_db] = _get_test_db

    original_fetcher = links_module._fetch_destination_metadata

    async def _noop(link_id: UUID) -> None:
        return None

    links_module._fetch_destination_metadata = _noop  # type: ignore[assignment]

    try:
        yield test_sessionmaker
    finally:
        links_module._fetch_destination_metadata = original_fetcher  # type: ignore[assignment]
        app.dependency_overrides.pop(get_db, None)
        await test_engine.dispose()
        redis_module._redis_pool = None


@pytest_asyncio.fixture(loop_scope="module")
async def client() -> AsyncClient:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


async def _register(client: AsyncClient) -> dict[str, Any]:
    email = f"cand-{uuid.uuid4().hex[:10]}@example.com"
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


@pytest_asyncio.fixture(loop_scope="module")
async def user_a(client: AsyncClient) -> dict[str, Any]:
    return await _register(client)


@pytest_asyncio.fixture(loop_scope="module")
async def user_b(client: AsyncClient) -> dict[str, Any]:
    return await _register(client)


# --------------------------------------------------------------------------- #
# Required 7 tests per spec §F12
# --------------------------------------------------------------------------- #


async def test_create_candidate_returns_emoji_and_rerolls_remaining_3(
    client: AsyncClient, user_a: dict[str, Any]
) -> None:
    resp = await client.post(
        "/api/links/candidate",
        headers=user_a["auth"],
        json={"url": "https://example.com/one"},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["error"] is None
    data = body["data"]
    uuid.UUID(data["candidate_id"])
    assert isinstance(data["emoji_code"], str) and len(data["emoji_code"]) >= 2
    assert data["rerolls_remaining"] == 3


async def test_reroll_changes_emoji_and_decrements_remaining(
    client: AsyncClient, user_a: dict[str, Any]
) -> None:
    cand = await client.post(
        "/api/links/candidate",
        headers=user_a["auth"],
        json={"url": "https://example.com/two"},
    )
    assert cand.status_code == 201
    candidate_id = cand.json()["data"]["candidate_id"]

    r = await client.post(
        f"/api/links/candidate/{candidate_id}/reroll",
        headers=user_a["auth"],
    )
    assert r.status_code == 200, r.text
    data = r.json()["data"]
    assert data["candidate_id"] == candidate_id
    assert isinstance(data["emoji_code"], str)
    assert data["rerolls_remaining"] == 2


async def test_fourth_reroll_returns_400(
    client: AsyncClient, user_a: dict[str, Any]
) -> None:
    cand = await client.post(
        "/api/links/candidate",
        headers=user_a["auth"],
        json={"url": "https://example.com/four"},
    )
    assert cand.status_code == 201
    candidate_id = cand.json()["data"]["candidate_id"]

    for _ in range(3):
        r = await client.post(
            f"/api/links/candidate/{candidate_id}/reroll",
            headers=user_a["auth"],
        )
        assert r.status_code == 200, r.text

    blocked = await client.post(
        f"/api/links/candidate/{candidate_id}/reroll",
        headers=user_a["auth"],
    )
    assert blocked.status_code == 400, blocked.text
    body = blocked.json()
    assert body["data"] is None
    assert body["error"]["code"] in ("max_rerolls", "no_rerolls_left")


async def test_confirm_persists_link_and_deletes_candidate(
    client: AsyncClient, user_a: dict[str, Any]
) -> None:
    cand = await client.post(
        "/api/links/candidate",
        headers=user_a["auth"],
        json={"url": "https://example.com/confirm"},
    )
    assert cand.status_code == 201
    candidate_id = cand.json()["data"]["candidate_id"]
    emoji_code = cand.json()["data"]["emoji_code"]

    resp = await client.post(
        f"/api/links/candidate/{candidate_id}/confirm",
        headers=user_a["auth"],
    )
    assert resp.status_code in (200, 201), resp.text
    body = resp.json()
    assert body["error"] is None
    link = body["data"]
    assert link["emoji_code"] == emoji_code
    assert link["original_url"] == "https://example.com/confirm"

    async for r in get_redis():
        assert await r.get(f"candidate:{candidate_id}") is None
        break

    listing = await client.get("/api/links", headers=user_a["auth"])
    assert listing.status_code == 200
    codes = [row["emoji_code"] for row in listing.json()["links"]]
    assert emoji_code in codes


async def test_confirm_unknown_candidate_returns_404(
    client: AsyncClient, user_a: dict[str, Any]
) -> None:
    bogus = str(uuid.uuid4())
    resp = await client.post(
        f"/api/links/candidate/{bogus}/confirm",
        headers=user_a["auth"],
    )
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "not_found"


async def test_confirm_sets_created_with_max_reroll_when_3_rerolls_used(
    client: AsyncClient,
    user_a: dict[str, Any],
    _isolate,
) -> None:
    cand = await client.post(
        "/api/links/candidate",
        headers=user_a["auth"],
        json={"url": "https://example.com/junkie"},
    )
    assert cand.status_code == 201
    candidate_id = cand.json()["data"]["candidate_id"]

    for _ in range(3):
        r = await client.post(
            f"/api/links/candidate/{candidate_id}/reroll",
            headers=user_a["auth"],
        )
        assert r.status_code == 200, r.text

    confirm = await client.post(
        f"/api/links/candidate/{candidate_id}/confirm",
        headers=user_a["auth"],
    )
    assert confirm.status_code in (200, 201), confirm.text
    link_id = confirm.json()["data"]["id"]

    from sqlalchemy import select

    from app.models.link import Link

    test_sessionmaker = _isolate
    async with test_sessionmaker() as session:
        result = await session.execute(
            select(Link.created_with_max_reroll).where(Link.id == link_id)
        )
        assert result.scalar_one() is True


async def test_legacy_post_api_links_still_works(
    client: AsyncClient, user_b: dict[str, Any]
) -> None:
    resp = await client.post(
        "/api/links",
        headers=user_b["auth"],
        json={"url": "https://example.com/legacy"},
    )
    assert resp.status_code in (200, 201), resp.text
    body = resp.json()
    # Legacy shape: not enveloped — LinkResponse fields directly.
    assert "emoji_code" in body
    assert body["original_url"] == "https://example.com/legacy"
    assert "id" in body

    listing = await client.get("/api/links", headers=user_b["auth"])
    assert listing.status_code == 200
    codes = [row["emoji_code"] for row in listing.json()["links"]]
    assert body["emoji_code"] in codes
