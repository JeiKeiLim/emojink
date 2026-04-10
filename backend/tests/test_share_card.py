"""Behavioral tests for the /api/share/{link_id}/card.png endpoint (spec §F5).

Drives the real FastAPI app via ASGITransport so Pillow rendering, Redis
caching, and the SQLAlchemy lookups all run end-to-end. Also covers the
scenario A10 fallback where the color-emoji font is unavailable.
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace
from typing import Any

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
from app.middleware.rate_limit import check_redirect_rate_limit
from app.redis_client import get_redis
from app.routes import share as share_route
from app.services import share_card

pytestmark = pytest.mark.asyncio(loop_scope="module")

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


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

    async def _noop_rate_limit() -> None:
        return None

    app.dependency_overrides[get_db] = _get_test_db
    app.dependency_overrides[check_redirect_rate_limit] = _noop_rate_limit

    original_fetcher = links_module._fetch_destination_metadata

    async def _noop_fetch(link_id):
        return None

    links_module._fetch_destination_metadata = _noop_fetch  # type: ignore[assignment]

    try:
        yield test_sessionmaker
    finally:
        links_module._fetch_destination_metadata = original_fetcher  # type: ignore[assignment]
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
    email = f"share-{uuid.uuid4().hex[:10]}@example.com"
    resp = await client.post(
        "/api/auth/register",
        json={"email": email, "password": "pa55word-strong"},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    return {
        "user_id": body["user"]["id"],
        "auth": {"Authorization": f"Bearer {body['access_token']}"},
    }


async def _create_link(
    client: AsyncClient, auth: dict[str, str], url: str = "https://example.com/sc"
) -> dict[str, Any]:
    resp = await client.post("/api/links", headers=auth, json={"url": url})
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


async def _clear_card_cache(link_id: str) -> None:
    async for r in get_redis():
        await r.delete(f"sharecard:{link_id}")
        break


# --------------------------------------------------------------------------- #


async def test_share_card_returns_png_bytes(client: AsyncClient) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/pngtest")
    link_id = link["id"]
    await _clear_card_cache(link_id)

    resp = await client.get(f"/api/share/{link_id}/card.png")
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == "image/png"
    content = resp.content
    assert content[:8] == PNG_SIGNATURE, "response is not a valid PNG"
    assert len(content) > 1024, f"PNG unreasonably small: {len(content)} bytes"


async def test_share_card_unknown_link_returns_404(client: AsyncClient) -> None:
    # Well-formed UUID, but no matching link row.
    missing = str(uuid.uuid4())
    await _clear_card_cache(missing)
    resp = await client.get(f"/api/share/{missing}/card.png")
    assert resp.status_code == 404


async def test_share_card_bad_uuid_returns_404(client: AsyncClient) -> None:
    resp = await client.get("/api/share/not-a-uuid/card.png")
    assert resp.status_code == 404


async def test_share_card_cache_hit_does_not_rerender(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/cachehit")
    link_id = link["id"]
    await _clear_card_cache(link_id)

    call_count = {"n": 0}
    real_render = share_card.render_png

    def _counting_render(*args: Any, **kwargs: Any) -> bytes:
        call_count["n"] += 1
        return real_render(*args, **kwargs)

    monkeypatch.setattr(share_route.share_card, "render_png", _counting_render)

    first = await client.get(f"/api/share/{link_id}/card.png")
    assert first.status_code == 200
    assert first.content[:8] == PNG_SIGNATURE
    assert call_count["n"] == 1, "first request must render"

    second = await client.get(f"/api/share/{link_id}/card.png")
    assert second.status_code == 200
    assert second.content[:8] == PNG_SIGNATURE
    assert call_count["n"] == 1, "cache hit must not re-render"
    # Cached bytes must round-trip identically.
    assert second.content == first.content


async def test_share_card_font_fallback_path_still_returns_png(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Scenario A10: if the emoji font fails to load/render, the endpoint
    must still return a valid PNG (text-only fallback with 🎉 placeholder).
    """
    user = await _register(client)
    link = await _create_link(client, user["auth"], "https://example.com/fallback")
    link_id = link["id"]
    await _clear_card_cache(link_id)

    def _boom(*args: Any, **kwargs: Any) -> None:
        raise RuntimeError("simulated missing NotoColorEmoji strike")

    monkeypatch.setattr(share_card, "_render_color_emoji", _boom)

    resp = await client.get(f"/api/share/{link_id}/card.png")
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"] == "image/png"
    assert resp.content[:8] == PNG_SIGNATURE
    assert len(resp.content) > 1024


async def test_share_card_renders_direct_with_no_user_profile() -> None:
    """render_png() must tolerate a None user_profile and produce a PNG."""
    fake_link = SimpleNamespace(
        emoji_code="🎉🎉",
        original_url="https://example.com/direct",
        destination_title="A very long destination title that forces wrapping across two lines and then some",
        click_count=42,
    )
    png = share_card.render_png(fake_link, None, reactions_count=7)
    assert png[:8] == PNG_SIGNATURE
    assert len(png) > 1024
