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


# --------------------------------------------------------------------------- #
# Regression tests for the 3 defects fixed in commit 0a59a5a
# (IntegrityError retry, confirm cleanup on failure, atomic reroll cap)
# --------------------------------------------------------------------------- #


async def test_persist_link_retries_on_emoji_collision(
    client: AsyncClient,
    _isolate,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """_persist_link must retry once on UNIQUE collision and still succeed.

    Calls ``_persist_link`` directly with a session whose ``commit`` raises
    IntegrityError on the first invocation, then delegates to the real commit.
    A successful return with a regenerated emoji proves the internal retry
    branch runs.
    """
    from types import SimpleNamespace

    from sqlalchemy.exc import IntegrityError

    from app.routers.links import _persist_link

    user_info = await _register(client)
    test_sessionmaker = _isolate

    redis_conn: Any = None
    async for r in get_redis():
        redis_conn = r
        break
    assert redis_conn is not None

    # Detached stand-in: _persist_link only reads ``user.id``, so we avoid
    # attaching a real User row to the session — rollback would otherwise
    # expire its attributes and break the retry branch's ``user.id`` access.
    user_stub = SimpleNamespace(id=UUID(user_info["user_id"]))

    async with test_sessionmaker() as session:
        original_commit = session.commit
        call_count = {"n": 0}

        async def flaky_commit() -> None:
            call_count["n"] += 1
            if call_count["n"] == 1:
                raise IntegrityError(
                    "INSERT INTO links", {}, Exception("duplicate key")
                )
            await original_commit()

        monkeypatch.setattr(session, "commit", flaky_commit)

        seed_code = "🟥🟧🟨🟩"  # the retry will regenerate past this
        link = await _persist_link(
            db=session,
            redis_client=redis_conn,
            user=user_stub,  # type: ignore[arg-type]
            url="https://example.com/retry",
            emoji_code=seed_code,
            expires_at=None,
            reroll_count=0,
        )

    assert link is not None
    # The retry branch must have fired (raise, rollback, regen, commit).
    assert call_count["n"] >= 2
    assert link.emoji_code != seed_code
    assert link.original_url == "https://example.com/retry"


async def test_confirm_failure_deletes_candidate(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """If _persist_link raises, the Redis candidate must be cleaned up.

    A second confirm attempt must get 404 (not a duplicate persist attempt),
    proving the except-Exception branch deleted the candidate.
    """
    user = await _register(client)

    cand = await client.post(
        "/api/links/candidate",
        headers=user["auth"],
        json={"url": "https://example.com/fail"},
    )
    assert cand.status_code == 201, cand.text
    candidate_id = cand.json()["data"]["candidate_id"]

    async def _boom(*args: Any, **kwargs: Any) -> Any:
        raise RuntimeError("simulated persist failure")

    monkeypatch.setattr(links_module, "_persist_link", _boom)

    # ASGITransport re-raises unhandled server exceptions to the client,
    # so the first confirm surfaces RuntimeError rather than a 500 response.
    # The observable guarantee we care about is post-raise cleanup.
    with pytest.raises(RuntimeError, match="simulated persist failure"):
        await client.post(
            f"/api/links/candidate/{candidate_id}/confirm",
            headers=user["auth"],
        )

    # Candidate must have been deleted — verify directly via Redis.
    async for r in get_redis():
        assert await r.get(f"candidate:{candidate_id}") is None
        break

    # And a client retry must now get a clean 404 envelope.
    second = await client.post(
        f"/api/links/candidate/{candidate_id}/confirm",
        headers=user["auth"],
    )
    assert second.status_code == 404, second.text
    assert second.json()["error"]["code"] == "not_found"


async def test_concurrent_reroll_respects_cap(client: AsyncClient) -> None:
    """5 parallel rerolls on one candidate must not exceed the 3-reroll cap."""
    import asyncio

    user = await _register(client)

    cand = await client.post(
        "/api/links/candidate",
        headers=user["auth"],
        json={"url": "https://example.com/race"},
    )
    assert cand.status_code == 201, cand.text
    candidate_id = cand.json()["data"]["candidate_id"]

    async def _do_reroll():
        return await client.post(
            f"/api/links/candidate/{candidate_id}/reroll",
            headers=user["auth"],
        )

    results = await asyncio.gather(
        *[_do_reroll() for _ in range(5)], return_exceptions=True
    )
    statuses = [r.status_code for r in results if hasattr(r, "status_code")]
    successes = sum(1 for s in statuses if s in (200, 201))
    assert successes <= 3, (
        f"Expected <=3 successful rerolls, got {successes} (statuses={statuses})"
    )

    final = await client.post(
        f"/api/links/candidate/{candidate_id}/reroll",
        headers=user["auth"],
    )
    if final.status_code in (200, 201):
        assert final.json()["data"]["rerolls_remaining"] >= 0
