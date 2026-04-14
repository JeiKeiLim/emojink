"""Behavioral tests for the User Profile API (spec §F8-F9).

Covers the observable contract of the four endpoints registered by
``app.routers.profiles``:

- ``GET  /api/profiles/me``
- ``PATCH /api/profiles/me``
- ``POST /api/profiles/me/username``
- ``GET  /api/profiles/{username}``

Tests exercise the real FastAPI app over an in-process ASGI transport so
request parsing, dependency injection, DB writes, and Redis rate limiting
all run end-to-end. Each test uses a unique email and a unique username
seed so runs don't clash with data from previous runs.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient

from app.main import app
from app.redis_client import get_redis

pytestmark = pytest.mark.asyncio(loop_scope="module")


# --------------------------------------------------------------------------- #
# Fixtures
# --------------------------------------------------------------------------- #


@pytest.fixture(scope="module")
def anyio_backend() -> str:
    return "asyncio"


@pytest_asyncio.fixture(loop_scope="module")
async def client() -> AsyncClient:
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac


@pytest_asyncio.fixture(loop_scope="module")
async def registered_user(client: AsyncClient) -> dict[str, Any]:
    """Create a fresh user via the auth router and return credentials + token."""
    email = f"profile-{uuid.uuid4().hex[:10]}@example.com"
    password = "pa55word-strong"
    resp = await client.post(
        "/api/auth/register",
        json={"email": email, "password": password},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    token = body["access_token"]
    user_id = body["user"]["id"]

    # Wipe any residual rate-limit key so repeated local runs don't see 429s.
    async for r in get_redis():
        await r.delete(f"ratelimit:username:{user_id}")
        break

    return {
        "email": email,
        "password": password,
        "token": token,
        "user_id": user_id,
        "auth_header": {"Authorization": f"Bearer {token}"},
    }


@pytest_asyncio.fixture(loop_scope="module")
async def second_user(client: AsyncClient) -> dict[str, Any]:
    email = f"profile-{uuid.uuid4().hex[:10]}@example.com"
    password = "pa55word-strong"
    resp = await client.post(
        "/api/auth/register",
        json={"email": email, "password": password},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    return {
        "token": body["access_token"],
        "user_id": body["user"]["id"],
        "auth_header": {"Authorization": f"Bearer {body['access_token']}"},
    }


def _unique_username(prefix: str = "u") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}"


# --------------------------------------------------------------------------- #
# GET /api/profiles/me
# --------------------------------------------------------------------------- #


async def test_get_me_returns_enveloped_default_profile(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.get("/api/profiles/me", headers=registered_user["auth_header"])

    assert resp.status_code == 200
    body = resp.json()
    assert body["error"] is None
    data = body["data"]
    assert data["user_id"] == registered_user["user_id"]
    # A brand-new user has no claimed username yet.
    assert data["username"] is None
    # Defaults per spec §F8.
    assert data["avatar_emoji"] == "🎉"
    assert data["is_public"] is True
    assert data["default_expiration"] == "never"
    assert data["default_emoji_length"] == 2


async def test_get_me_requires_auth(client: AsyncClient) -> None:
    resp = await client.get("/api/profiles/me")
    # Missing bearer → HTTPBearer auto-errors before the route runs.
    assert resp.status_code in (401, 403)


# --------------------------------------------------------------------------- #
# POST /api/profiles/me/username — claim flow
# --------------------------------------------------------------------------- #


async def test_claim_username_succeeds_and_persists(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    username = _unique_username("alice")
    resp = await client.post(
        "/api/profiles/me/username",
        headers=registered_user["auth_header"],
        json={"username": username},
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["error"] is None
    assert body["data"]["username"] == username

    # Re-read via GET /me to prove it persisted across requests.
    me = await client.get("/api/profiles/me", headers=registered_user["auth_header"])
    assert me.status_code == 200
    assert me.json()["data"]["username"] == username


async def test_claim_username_rejects_invalid_format(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    for bad in ["ab", "UPPER", "with space", "😀emoji", "has-dash", "x" * 21]:
        resp = await client.post(
            "/api/profiles/me/username",
            headers=registered_user["auth_header"],
            json={"username": bad},
        )
        assert resp.status_code == 400, (bad, resp.text)
        body = resp.json()
        assert body["data"] is None
        assert body["error"]["code"] == "invalid_format"


async def test_claim_username_rejects_reserved_slug(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    # Iron Law 17: reserved list enforced before DB.
    resp = await client.post(
        "/api/profiles/me/username",
        headers=registered_user["auth_header"],
        json={"username": "admin"},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["error"]["code"] == "reserved"


async def test_claim_duplicate_username_conflicts(
    client: AsyncClient,
    registered_user: dict[str, Any],
    second_user: dict[str, Any],
) -> None:
    username = _unique_username("dup")

    first = await client.post(
        "/api/profiles/me/username",
        headers=registered_user["auth_header"],
        json={"username": username},
    )
    assert first.status_code == 200, first.text

    # Second user tries to grab the same one → 409 conflict, DB unique.
    second = await client.post(
        "/api/profiles/me/username",
        headers=second_user["auth_header"],
        json={"username": username},
    )
    assert second.status_code == 409, second.text
    body = second.json()
    assert body["error"]["code"] == "conflict"
    assert body["data"] is None


async def test_username_rate_limit_blocks_fourth_change_in_window(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    # 3 successful claims in a row, then the 4th must be rate-limited.
    for i in range(3):
        resp = await client.post(
            "/api/profiles/me/username",
            headers=registered_user["auth_header"],
            json={"username": _unique_username(f"rl{i}")},
        )
        assert resp.status_code == 200, (i, resp.text)

    blocked = await client.post(
        "/api/profiles/me/username",
        headers=registered_user["auth_header"],
        json={"username": _unique_username("rl3")},
    )
    assert blocked.status_code == 429, blocked.text
    body = blocked.json()
    assert body["error"]["code"] == "rate_limited"


# --------------------------------------------------------------------------- #
# PATCH /api/profiles/me — validation
# --------------------------------------------------------------------------- #


async def test_patch_profile_updates_allowed_fields(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    payload = {
        "display_name": "Alice the Great",
        "bio": "I make tiny emoji URLs and big plans.",
        "avatar_emoji": "🚀",
        "is_public": True,
        "default_expiration": "7d",
        "default_emoji_length": 4,
    }
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json=payload,
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["display_name"] == "Alice the Great"
    assert data["bio"].startswith("I make tiny emoji URLs")
    assert data["avatar_emoji"] == "🚀"
    assert data["default_expiration"] == "7d"
    assert data["default_emoji_length"] == 4


async def test_patch_rejects_bio_over_280_chars(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"bio": "x" * 281},
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["error"]["code"] == "validation"


async def test_patch_rejects_display_name_over_60_chars(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"display_name": "x" * 61},
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["error"]["code"] == "validation"


async def test_patch_rejects_avatar_outside_curated_set(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    # A ZWJ / skin-tone emoji that's explicitly excluded by the curated set.
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"avatar_emoji": "👨‍👩‍👧"},
    )
    assert resp.status_code == 400, resp.text
    assert resp.json()["error"]["code"] == "validation"


async def test_patch_rejects_invalid_expiration(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"default_expiration": "forever"},
    )
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "validation"


async def test_patch_rejects_emoji_length_out_of_range(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    for bad in [1, 6]:
        resp = await client.patch(
            "/api/profiles/me",
            headers=registered_user["auth_header"],
            json={"default_emoji_length": bad},
        )
        assert resp.status_code == 400, (bad, resp.text)
        assert resp.json()["error"]["code"] == "validation"


async def test_patch_rejects_explicit_null_for_is_public(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"is_public": None},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "validation"


async def test_patch_rejects_explicit_null_for_default_expiration(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"default_expiration": None},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "validation"


async def test_patch_rejects_explicit_null_for_default_emoji_length(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"default_emoji_length": None},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "validation"


async def test_patch_rejects_explicit_null_for_avatar_emoji(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    resp = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"avatar_emoji": None},
    )
    assert resp.status_code == 400, resp.text
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "validation"


# --------------------------------------------------------------------------- #
# GET /api/profiles/{username} — public visibility
# --------------------------------------------------------------------------- #


async def test_public_profile_returns_public_data(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    username = _unique_username("pub")
    claim = await client.post(
        "/api/profiles/me/username",
        headers=registered_user["auth_header"],
        json={"username": username},
    )
    assert claim.status_code == 200, claim.text

    await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"display_name": "Public Pat", "bio": "Hello world"},
    )

    # Unauthed lookup — no Authorization header.
    resp = await client.get(f"/api/profiles/{username}")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["error"] is None
    data = body["data"]
    assert data["username"] == username
    assert data["display_name"] == "Public Pat"
    assert data["user_id"] == registered_user["user_id"]
    assert data["stats"]["link_count"] == 0
    assert data["stats"]["total_clicks"] == 0
    assert data["badges"] == []


async def test_private_profile_returns_404(
    client: AsyncClient, registered_user: dict[str, Any]
) -> None:
    username = _unique_username("priv")
    claim = await client.post(
        "/api/profiles/me/username",
        headers=registered_user["auth_header"],
        json={"username": username},
    )
    assert claim.status_code == 200, claim.text

    hide = await client.patch(
        "/api/profiles/me",
        headers=registered_user["auth_header"],
        json={"is_public": False},
    )
    assert hide.status_code == 200

    resp = await client.get(f"/api/profiles/{username}")
    assert resp.status_code == 404
    body = resp.json()
    assert body["data"] is None
    assert body["error"]["code"] == "not_found"


async def test_public_profile_unknown_username_returns_404(
    client: AsyncClient,
) -> None:
    resp = await client.get(f"/api/profiles/{_unique_username('nobody')}")
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "not_found"


# --------------------------------------------------------------------------- #
# Regression tests for oracle-leak gaps (retry 2)
# --------------------------------------------------------------------------- #


async def _register_fresh_user(client: AsyncClient) -> dict[str, Any]:
    """Register a brand-new user with a clean rate-limit bucket."""
    email = f"profile-{uuid.uuid4().hex[:10]}@example.com"
    password = "pa55word-strong"
    resp = await client.post(
        "/api/auth/register",
        json={"email": email, "password": password},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    user_id = body["user"]["id"]
    async for r in get_redis():
        await r.delete(f"ratelimit:username:{user_id}")
        break
    return {
        "user_id": user_id,
        "auth_header": {"Authorization": f"Bearer {body['access_token']}"},
    }


async def test_public_profile_includes_public_links(
    client: AsyncClient,
) -> None:
    """Oracle-leak regression: public profile payload must surface the
    owner's recent links so visitors can actually click through."""
    user = await _register_fresh_user(client)
    username = _unique_username("plink")

    claim = await client.post(
        "/api/profiles/me/username",
        headers=user["auth_header"],
        json={"username": username},
    )
    assert claim.status_code == 200, claim.text

    create = await client.post(
        "/api/links",
        headers=user["auth_header"],
        json={"url": "https://example.com/plink"},
    )
    assert create.status_code in (200, 201), create.text

    resp = await client.get(f"/api/profiles/{username}")
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert "public_links" in data
    assert len(data["public_links"]) >= 1
    link = data["public_links"][0]
    assert "emoji_code" in link
    assert "click_count" in link


async def test_patch_clears_display_name_and_bio_with_null(
    client: AsyncClient,
) -> None:
    """Oracle-leak regression: PATCH must accept explicit null on nullable
    text fields and clear them — observable via GET /me afterwards."""
    user = await _register_fresh_user(client)

    first = await client.patch(
        "/api/profiles/me",
        headers=user["auth_header"],
        json={"display_name": "Hello", "bio": "World"},
    )
    assert first.status_code == 200, first.text
    assert first.json()["data"]["display_name"] == "Hello"
    assert first.json()["data"]["bio"] == "World"

    cleared = await client.patch(
        "/api/profiles/me",
        headers=user["auth_header"],
        json={"display_name": None, "bio": None},
    )
    assert cleared.status_code == 200, cleared.text

    me = await client.get("/api/profiles/me", headers=user["auth_header"])
    data = me.json()["data"]
    assert data["display_name"] is None
    assert data["bio"] is None


async def test_fresh_user_can_patch_without_avatar_emoji(
    client: AsyncClient,
) -> None:
    """Default avatar '🎉' must not poison subsequent PATCH calls.

    Regression: a brand-new user's profile is created with avatar_emoji='🎉'
    by the v2 social-iteration migration. The PATCH validator was rejecting
    that value as outside the curated set, so the user's first save (e.g.
    just changing display_name) returned 422 even though they never touched
    avatar_emoji. The default must round-trip through the validator.
    """
    user = await _register_fresh_user(client)

    me = await client.get("/api/profiles/me", headers=user["auth_header"])
    assert me.status_code == 200, me.text
    assert me.json()["data"]["avatar_emoji"] == "🎉"

    resp = await client.patch(
        "/api/profiles/me",
        headers=user["auth_header"],
        json={"display_name": "Alice"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()["data"]
    assert data["display_name"] == "Alice"
    assert data["avatar_emoji"] == "🎉"


async def test_patch_accepts_default_avatar_emoji_explicitly(
    client: AsyncClient,
) -> None:
    """Sending the default avatar '🎉' explicitly must also be accepted."""
    user = await _register_fresh_user(client)

    resp = await client.patch(
        "/api/profiles/me",
        headers=user["auth_header"],
        json={"avatar_emoji": "🎉"},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["data"]["avatar_emoji"] == "🎉"


async def test_get_me_is_idempotent_in_steady_state(
    client: AsyncClient,
) -> None:
    """Steady-state /me calls must not mutate ``badges_last_seen_at``:
    read paths must not become writes (Fix A regression guard)."""
    user = await _register_fresh_user(client)

    # Warm-up call: may award first-time badges and legitimately write.
    warm = await client.get("/api/profiles/me", headers=user["auth_header"])
    assert warm.status_code == 200, warm.text
    warm_body = warm.json()["data"]
    seen_after_warm = warm_body.get("updated_at")
    assert "newly_earned" in warm_body
    assert isinstance(warm_body["newly_earned"], list)

    # Steady-state: five more reads with no badge-qualifying activity.
    # All must return the same profile snapshot, proving no write happened.
    for _ in range(5):
        follow = await client.get("/api/profiles/me", headers=user["auth_header"])
        assert follow.status_code == 200
        body = follow.json()["data"]
        assert body.get("updated_at") == seen_after_warm
        assert body["newly_earned"] == []
