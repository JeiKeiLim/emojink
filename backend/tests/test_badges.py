"""Behavioral tests for the Badge system (spec §F11).

Covers:
- Pure evaluator: each criteria type fires at the documented threshold
  (link_count, link_clicks_single, link_clicks_total, reaction_count_single,
  reroll_maxed) and never below it.
- Endpoint contract: ``GET /api/users/{id}/badges`` returns the
  ``{data: {earned, locked}}`` envelope with progress on locked rows.
- End-to-end: creating a link via the real API and then hitting the badges
  endpoint awards "first-link" exactly once (idempotent re-calls).
- Viral seed: directly bumping ``click_count`` above 1000 on a real row
  awards the "viral" badge on the next evaluation.
- Profile integration: ``GET /api/profiles/me`` returns a ``newly_earned``
  flag that flips True once after the first qualifying action and goes
  back to False on the following request.

Tests exercise the real FastAPI app over an in-process ASGI transport so the
router, dependency injection, DB writes, and evaluator all run end-to-end.
"""
from __future__ import annotations

import uuid
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.config import settings
from app.database import get_db
from app.main import app
from app.models.badge import Badge
from app.models.link import Link
from app.models.user_badge import UserBadge
from app.services.badge_evaluator import award_badges, evaluate_badges
from app import redis_client as redis_module

pytestmark = pytest.mark.asyncio(loop_scope="module")


# --------------------------------------------------------------------------- #
# Fixtures
# --------------------------------------------------------------------------- #


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module", autouse=True)
async def _override_db_and_redis():
    """Fresh engine bound to this module's event loop (see test_reactions)."""
    redis_module._redis_pool = None

    test_engine = create_async_engine(settings.DATABASE_URL, echo=False)
    test_sessionmaker = async_sessionmaker(
        test_engine, class_=AsyncSession, expire_on_commit=False
    )

    async def _get_test_db():
        async with test_sessionmaker() as session:
            yield session

    app.dependency_overrides[get_db] = _get_test_db
    app.state.test_sessionmaker = test_sessionmaker
    try:
        yield test_sessionmaker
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
    email = f"badge-{uuid.uuid4().hex[:10]}@example.com"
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


async def _insert_link(
    sessionmaker: async_sessionmaker,
    user_id: uuid.UUID,
    *,
    click_count: int = 0,
    created_with_max_reroll: bool = False,
) -> uuid.UUID:
    link_id = uuid.uuid4()
    async with sessionmaker() as db:
        await db.execute(
            insert(Link).values(
                id=link_id,
                user_id=user_id,
                emoji_code="bd" + uuid.uuid4().hex[:14],
                original_url="https://example.com",
                click_count=click_count,
                created_with_max_reroll=created_with_max_reroll,
            )
        )
        await db.commit()
    return link_id


# --------------------------------------------------------------------------- #
# Pure evaluator — each criteria type
# --------------------------------------------------------------------------- #


async def test_first_link_awarded_after_first_link_creation(
    client: AsyncClient, _override_db_and_redis
) -> None:
    user = await _register(client)
    # Before any link, the user qualifies for zero badges.
    async with _override_db_and_redis() as db:
        pre = await evaluate_badges(uuid.UUID(user["user_id"]), db)
    assert "first-link" not in pre

    # Create exactly one link via the real API.
    create_resp = await client.post(
        "/api/links", headers=user["auth_header"], json={"url": "https://example.com"}
    )
    assert create_resp.status_code == 201, create_resp.text

    async with _override_db_and_redis() as db:
        post = await evaluate_badges(uuid.UUID(user["user_id"]), db)
    assert "first-link" in post


async def test_link_clicks_single_viral_at_1000(
    client: AsyncClient, _override_db_and_redis
) -> None:
    """Spec table: ``viral`` fires when one link crosses 1000 clicks."""
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])

    # Seed: insert a single link with exactly 999 clicks → below threshold.
    link_id = await _insert_link(
        _override_db_and_redis, user_uuid, click_count=999
    )
    async with _override_db_and_redis() as db:
        below = await evaluate_badges(user_uuid, db)
    assert "viral" not in below, "999 clicks should not award viral"
    # century-club is 100 → should already be present.
    assert "century-club" in below

    # Bump that same link's click_count to 1000 → crosses the threshold.
    async with _override_db_and_redis() as db:
        await db.execute(
            update(Link).where(Link.id == link_id).values(click_count=1000)
        )
        await db.commit()
    async with _override_db_and_redis() as db:
        at = await evaluate_badges(user_uuid, db)
    assert "viral" in at


async def test_link_clicks_total_traffic_god(
    client: AsyncClient, _override_db_and_redis
) -> None:
    """Spec table: ``traffic-god`` fires when total clicks crosses 100000."""
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])

    # 12 links at 9k each → total 108k (over traffic-god), single-link max 9k
    # (under every single-link threshold including century-club at 100 … wait
    # 9k > 100, so century-club is expected; but mega-viral at 10k is NOT).
    for _ in range(12):
        await _insert_link(_override_db_and_redis, user_uuid, click_count=9_000)

    async with _override_db_and_redis() as db:
        result = await evaluate_badges(user_uuid, db)
    assert "traffic-god" in result
    # Mega-viral requires a single link with >= 10k clicks — none qualify.
    assert "mega-viral" not in result


async def test_link_count_collector_at_50(
    client: AsyncClient, _override_db_and_redis
) -> None:
    """Spec table: ``collector`` fires at 50 links total."""
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])

    for _ in range(49):
        await _insert_link(_override_db_and_redis, user_uuid)
    async with _override_db_and_redis() as db:
        below = await evaluate_badges(user_uuid, db)
    assert "collector" not in below

    await _insert_link(_override_db_and_redis, user_uuid)  # 50th
    async with _override_db_and_redis() as db:
        at = await evaluate_badges(user_uuid, db)
    assert "collector" in at


async def test_reaction_count_single_magnet_at_50(
    client: AsyncClient, _override_db_and_redis
) -> None:
    """Spec table: ``reaction-magnet`` fires when one link gets 50 reactions."""
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])
    link_id = await _insert_link(_override_db_and_redis, user_uuid)

    # Directly seed 50 distinct reactions (50 unique ip_hashes on the same
    # link and emoji) — fastest path to the threshold without burning the
    # public 60/hr rate limit on the reactions endpoint.
    from app.models.reaction import Reaction

    async with _override_db_and_redis() as db:
        for i in range(50):
            await db.execute(
                insert(Reaction).values(
                    id=uuid.uuid4(),
                    link_id=link_id,
                    emoji="🔥",
                    ip_hash=f"ipseed{i:03d}" + "0" * 48,
                )
            )
        await db.commit()

    async with _override_db_and_redis() as db:
        result = await evaluate_badges(user_uuid, db)
    assert "reaction-magnet" in result


async def test_reroll_maxed_awards_reroll_junkie(
    client: AsyncClient, _override_db_and_redis
) -> None:
    """Spec table: ``reroll-junkie`` fires for any link flagged reroll-maxed."""
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])

    # A link without the flag does NOT award the badge.
    await _insert_link(_override_db_and_redis, user_uuid)
    async with _override_db_and_redis() as db:
        before = await evaluate_badges(user_uuid, db)
    assert "reroll-junkie" not in before

    # A second link with the flag set DOES award it.
    await _insert_link(
        _override_db_and_redis, user_uuid, created_with_max_reroll=True
    )
    async with _override_db_and_redis() as db:
        after = await evaluate_badges(user_uuid, db)
    assert "reroll-junkie" in after


# --------------------------------------------------------------------------- #
# Idempotent awarding
# --------------------------------------------------------------------------- #


async def test_award_badges_is_idempotent(
    client: AsyncClient, _override_db_and_redis
) -> None:
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])
    await _insert_link(_override_db_and_redis, user_uuid)

    async with _override_db_and_redis() as db:
        first = await award_badges(user_uuid, db)
    assert "first-link" in first

    async with _override_db_and_redis() as db:
        second = await award_badges(user_uuid, db)
    assert "first-link" not in second  # already awarded, not "new"

    # Exactly one row in user_badges for (user, first-link).
    async with _override_db_and_redis() as db:
        rows = (
            await db.execute(
                select(UserBadge)
                .join(Badge, UserBadge.badge_id == Badge.id)
                .where(UserBadge.user_id == user_uuid)
                .where(Badge.slug == "first-link")
            )
        ).all()
    assert len(rows) == 1


# --------------------------------------------------------------------------- #
# Endpoint contract — GET /api/users/{id}/badges
# --------------------------------------------------------------------------- #


async def test_get_user_badges_envelope_and_progress(
    client: AsyncClient, _override_db_and_redis
) -> None:
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])
    # Seed one link so "first-link" is earned and others are locked.
    await _insert_link(_override_db_and_redis, user_uuid)

    resp = await client.get(f"/api/users/{user_uuid}/badges")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["error"] is None
    data = body["data"]
    assert "earned" in data and "locked" in data

    earned_slugs = {b["slug"] for b in data["earned"]}
    assert "first-link" in earned_slugs
    # Every earned entry carries an earned_at timestamp.
    for e in data["earned"]:
        assert "earned_at" in e

    # Locked entries always carry progress_current and progress_percent.
    locked_slugs = {b["slug"] for b in data["locked"]}
    assert "collector" in locked_slugs  # 50 links threshold
    collector = next(b for b in data["locked"] if b["slug"] == "collector")
    assert collector["progress_current"] == 1
    assert collector["threshold"] == 50
    # 1/50 = 2%, clamped 0..99.
    assert 0 <= collector["progress_percent"] < 100


async def test_get_user_badges_triggers_on_demand_evaluation(
    client: AsyncClient, _override_db_and_redis
) -> None:
    """Bumping a link's click_count then GET'ing should award ``viral``.

    Also asserts the endpoint never needs a separate "refresh" call — the
    awarded badge appears in ``earned`` on the very next response.
    """
    user = await _register(client)
    user_uuid = uuid.UUID(user["user_id"])
    link_id = await _insert_link(_override_db_and_redis, user_uuid, click_count=500)

    # First call — below the 1000-click threshold, ``viral`` is locked.
    first = await client.get(f"/api/users/{user_uuid}/badges")
    first_locked_slugs = {b["slug"] for b in first.json()["data"]["locked"]}
    assert "viral" in first_locked_slugs

    # Seed 1000 clicks on the same link.
    async with _override_db_and_redis() as db:
        await db.execute(
            update(Link).where(Link.id == link_id).values(click_count=1000)
        )
        await db.commit()

    # Second call — on-demand evaluation must move ``viral`` into earned.
    second = await client.get(f"/api/users/{user_uuid}/badges")
    second_earned_slugs = {b["slug"] for b in second.json()["data"]["earned"]}
    assert "viral" in second_earned_slugs


async def test_get_user_badges_unknown_user_returns_404(
    client: AsyncClient,
) -> None:
    bogus = uuid.uuid4()
    resp = await client.get(f"/api/users/{bogus}/badges")
    assert resp.status_code == 404, resp.text
    assert resp.json()["error"]["code"] == "not_found"


# --------------------------------------------------------------------------- #
# Profile integration — newly_earned flag
# --------------------------------------------------------------------------- #


async def test_profiles_me_newly_earned_flag_flips_once(
    client: AsyncClient, _override_db_and_redis
) -> None:
    user = await _register(client)

    # First /me call before any badge-worthy action: newly_earned is empty.
    first = await client.get("/api/profiles/me", headers=user["auth_header"])
    assert first.status_code == 200
    assert first.json()["data"]["newly_earned"] == []

    # Create a link → qualifies for "first-link".
    create_resp = await client.post(
        "/api/links", headers=user["auth_header"], json={"url": "https://example.com"}
    )
    assert create_resp.status_code == 201, create_resp.text

    # Next /me call — newly_earned must contain first-link exactly once.
    second = await client.get("/api/profiles/me", headers=user["auth_header"])
    assert "first-link" in second.json()["data"]["newly_earned"]

    # Immediately calling again without new actions must flip back to empty.
    third = await client.get("/api/profiles/me", headers=user["auth_header"])
    assert third.json()["data"]["newly_earned"] == []
