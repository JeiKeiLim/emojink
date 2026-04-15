"""Behavioral tests for the destination metadata fetcher (spec §F4).

Verifies the observable contract of ``fetch_metadata`` under the failure modes
called out by scenarios A6 (SSRF) and A7 (hang/oversized) and by harness iron
laws 11 and 12. The fetcher is a pure async function with two external
dependencies (DNS via ``socket.gethostbyname_ex`` and HTTP via
``httpx.AsyncClient``); both are patched here so the tests remain hermetic.
"""

from __future__ import annotations

import socket
from types import SimpleNamespace
from typing import Any, AsyncIterator
from unittest.mock import AsyncMock, patch

import pytest

from app.services import destination_fetcher
from app.services.destination_fetcher import fetch_metadata

pytestmark = pytest.mark.asyncio


# --------------------------------------------------------------------------- #
# Helpers: build a fake httpx response / client that the context-manager dance
# in ``fetch_metadata`` expects.
# --------------------------------------------------------------------------- #


class _FakeStreamResponse:
    def __init__(
        self,
        *,
        status_code: int = 200,
        content_type: str = "text/html; charset=utf-8",
        chunks: list[bytes] | None = None,
        raise_on_iter: Exception | None = None,
    ) -> None:
        self.status_code = status_code
        self.headers = {"content-type": content_type}
        self._chunks = chunks or []
        self._raise_on_iter = raise_on_iter

    async def __aenter__(self) -> "_FakeStreamResponse":
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:  # noqa: ANN001
        return None

    async def aiter_bytes(self) -> AsyncIterator[bytes]:
        if self._raise_on_iter is not None:
            raise self._raise_on_iter
        for chunk in self._chunks:
            yield chunk


class _FakeAsyncClient:
    def __init__(self, response: _FakeStreamResponse, **kwargs: Any) -> None:
        self._response = response
        self.kwargs = kwargs

    async def __aenter__(self) -> "_FakeAsyncClient":
        return self

    async def __aexit__(self, exc_type, exc, tb) -> None:  # noqa: ANN001
        return None

    def stream(self, method: str, url: str) -> _FakeStreamResponse:
        return self._response


def _patch_client(response: _FakeStreamResponse):
    """Patch ``httpx.AsyncClient`` inside the fetcher module."""
    captured: dict[str, Any] = {}

    def _factory(**kwargs: Any) -> _FakeAsyncClient:
        captured.update(kwargs)
        return _FakeAsyncClient(response, **kwargs)

    return (
        patch.object(destination_fetcher.httpx, "AsyncClient", _factory),
        captured,
    )


# --------------------------------------------------------------------------- #
# Scenario A6: SSRF — DNS resolves to an address on the blocklist.
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "resolved_ip",
    [
        "127.0.0.1",  # loopback
        "10.1.2.3",  # 10/8
        "172.16.99.1",  # 172.16/12
        "192.168.0.42",  # 192.168/16
        "169.254.169.254",  # link-local (AWS metadata)
        "::1",  # IPv6 loopback
        "fe80::1",  # IPv6 link-local
        "fc00::1",  # IPv6 ULA
    ],
)
async def test_fetch_metadata_blocks_private_ips(resolved_ip: str) -> None:
    """DNS resolving to any blocked range MUST return None and MUST NOT fetch."""
    http_mock = AsyncMock(side_effect=AssertionError("HTTP must not be called"))

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("evil.example.com", [], [resolved_ip]),
        ),
        patch.object(destination_fetcher.httpx, "AsyncClient", http_mock),
    ):
        result = await fetch_metadata("https://evil.example.com/path")

    assert result is None
    http_mock.assert_not_called()


async def test_fetch_metadata_blocks_any_private_ip_in_list() -> None:
    """If DNS returns a mix of public+private IPs, the request MUST be blocked."""
    http_mock = AsyncMock(side_effect=AssertionError("HTTP must not be called"))

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("rebind.example.com", [], ["93.184.216.34", "127.0.0.1"]),
        ),
        patch.object(destination_fetcher.httpx, "AsyncClient", http_mock),
    ):
        result = await fetch_metadata("https://rebind.example.com/")

    assert result is None
    http_mock.assert_not_called()


async def test_fetch_metadata_rejects_non_http_scheme() -> None:
    """file:// / ftp:// etc MUST be rejected without touching DNS."""
    dns_mock = AsyncMock(side_effect=AssertionError("DNS must not be called"))
    with patch.object(destination_fetcher.socket, "gethostbyname_ex", dns_mock):
        assert await fetch_metadata("file:///etc/passwd") is None
        assert await fetch_metadata("ftp://example.com/x") is None
        assert await fetch_metadata("javascript:alert(1)") is None
    dns_mock.assert_not_called()


async def test_rejects_0_0_0_0_unspecified() -> None:
    """0.0.0.0 routes to localhost on Linux; MUST be rejected before any HTTP."""
    http_mock = AsyncMock(side_effect=AssertionError("HTTP must not be called"))

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("unspec.example.com", [], ["0.0.0.0"]),
        ),
        patch.object(destination_fetcher.httpx, "AsyncClient", http_mock),
    ):
        result = await fetch_metadata("https://unspec.example.com/")

    assert result is None
    http_mock.assert_not_called()


async def test_rejects_multicast_224_0_0_1() -> None:
    """Multicast addresses MUST be rejected as defense-in-depth."""
    http_mock = AsyncMock(side_effect=AssertionError("HTTP must not be called"))

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("mcast.example.com", [], ["224.0.0.1"]),
        ),
        patch.object(destination_fetcher.httpx, "AsyncClient", http_mock),
    ):
        result = await fetch_metadata("https://mcast.example.com/")

    assert result is None
    http_mock.assert_not_called()


async def test_dns_lookup_runs_in_executor() -> None:
    """DNS resolution MUST be dispatched via run_in_executor, not called directly.

    Freezing the event loop on a blocking syscall would break every other
    concurrent request; this test verifies the fix by asserting run_in_executor
    is invoked with socket.gethostbyname_ex as the callable.
    """
    import asyncio as _asyncio

    captured: dict[str, Any] = {}
    real_loop = _asyncio.get_running_loop()

    async def _fake_executor_result() -> tuple[str, list[str], list[str]]:
        return ("example.com", [], ["93.184.216.34"])

    def _fake_run_in_executor(executor: Any, func: Any, *args: Any) -> Any:
        captured["func"] = func
        captured["args"] = args
        fut = real_loop.create_future()
        fut.set_result(("example.com", [], ["93.184.216.34"]))
        return fut

    response = _FakeStreamResponse(chunks=[HTML_DOC])
    client_patch, _ = _patch_client(response)

    class _FakeLoop:
        def __init__(self, inner: Any) -> None:
            self._inner = inner

        def run_in_executor(self, executor: Any, func: Any, *args: Any) -> Any:
            return _fake_run_in_executor(executor, func, *args)

    fake_loop = _FakeLoop(real_loop)

    with (
        patch.object(
            destination_fetcher.asyncio,
            "get_running_loop",
            return_value=fake_loop,
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/")

    assert result == {
        "title": "Example Domain",
        "og_image": "https://example.com/card.png",
    }
    assert captured["func"] is destination_fetcher.socket.gethostbyname_ex
    assert captured["args"] == ("example.com",)


async def test_fetch_metadata_dns_failure_returns_none() -> None:
    with patch.object(
        destination_fetcher.socket,
        "gethostbyname_ex",
        side_effect=socket.gaierror("nope"),
    ):
        assert await fetch_metadata("https://nxdomain.example.com/") is None


# --------------------------------------------------------------------------- #
# Happy path — successful HTML fetch, title + og:image extracted.
# --------------------------------------------------------------------------- #


HTML_DOC = b"""<!doctype html>
<html>
  <head>
    <title>  Example Domain  </title>
    <meta property="og:image" content="https://example.com/card.png">
  </head>
  <body>hello</body>
</html>"""


async def test_fetch_metadata_parses_title_and_og_image() -> None:
    response = _FakeStreamResponse(chunks=[HTML_DOC])
    client_patch, captured = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/")

    assert result == {
        "title": "Example Domain",
        "og_image": "https://example.com/card.png",
    }
    # Iron law 12: the client MUST be constructed with the polite UA and hard
    # limits that prevent hangs.
    assert captured["timeout"] == 5.0
    assert captured["follow_redirects"] is True
    assert captured["max_redirects"] == 5
    assert captured["headers"]["User-Agent"] == "Emojink/2.0 (+https://github.com/emojink/emojink)"


async def test_fetch_metadata_truncates_title_to_200_chars() -> None:
    long_title = "A" * 500
    doc = f"<html><head><title>{long_title}</title></head><body></body></html>".encode()
    response = _FakeStreamResponse(chunks=[doc])
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/")

    assert result is not None
    assert result["title"] == "A" * 200
    assert result["og_image"] is None


async def test_fetch_metadata_missing_og_image_returns_title_only() -> None:
    doc = b"<html><head><title>Just a title</title></head><body></body></html>"
    response = _FakeStreamResponse(chunks=[doc])
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/")

    assert result == {"title": "Just a title", "og_image": None}


# --------------------------------------------------------------------------- #
# Scenario A7: hang / oversized / timeout.
# --------------------------------------------------------------------------- #


async def test_fetch_metadata_aborts_on_response_over_512kb() -> None:
    big_chunk = b"x" * (524_288 + 1024)  # 512KB + 1KB
    response = _FakeStreamResponse(chunks=[big_chunk])
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("slow.example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://slow.example.com/")

    assert result is None


async def test_fetch_metadata_aborts_when_chunks_cross_limit() -> None:
    """Cap is enforced cumulatively across chunks, not per-chunk."""
    chunks = [b"a" * 200_000, b"b" * 200_000, b"c" * 200_000]  # 600KB total
    response = _FakeStreamResponse(chunks=chunks)
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("chunky.example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://chunky.example.com/")

    assert result is None


async def test_fetch_metadata_timeout_returns_none() -> None:
    import httpx

    def _raise_timeout(**kwargs: Any) -> None:
        raise httpx.ReadTimeout("too slow")

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("slow.example.com", [], ["93.184.216.34"]),
        ),
        patch.object(destination_fetcher.httpx, "AsyncClient", _raise_timeout),
    ):
        result = await fetch_metadata("https://slow.example.com/")

    assert result is None


async def test_fetch_metadata_non_html_content_type_returns_none() -> None:
    response = _FakeStreamResponse(
        content_type="application/pdf",
        chunks=[b"%PDF-1.4 ..."],
    )
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/file.pdf")

    assert result is None


async def test_fetch_metadata_http_error_status_returns_none() -> None:
    response = _FakeStreamResponse(status_code=404, chunks=[b"not found"])
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/missing")

    assert result is None


async def test_fetch_metadata_swallows_unexpected_exceptions() -> None:
    """The background task contract: never raise."""
    response = _FakeStreamResponse(raise_on_iter=RuntimeError("boom"))
    client_patch, _ = _patch_client(response)

    with (
        patch.object(
            destination_fetcher.socket,
            "gethostbyname_ex",
            return_value=("example.com", [], ["93.184.216.34"]),
        ),
        client_patch,
    ):
        result = await fetch_metadata("https://example.com/")

    assert result is None


# --------------------------------------------------------------------------- #
# update_link_metadata: integration with the Link model row.
# --------------------------------------------------------------------------- #


async def test_update_link_metadata_persists_fetched_fields() -> None:
    """When fetch_metadata returns data, the link row MUST be UPDATEd."""
    from uuid import uuid4

    from app.services.destination_fetcher import update_link_metadata

    link_id = uuid4()
    fake_link = SimpleNamespace(
        id=link_id,
        original_url="https://example.com/page",
        destination_title=None,
        destination_og_image=None,
    )

    session = SimpleNamespace()
    session.get = AsyncMock(return_value=fake_link)
    executed: list[Any] = []

    async def _execute(stmt: Any) -> None:
        executed.append(stmt)

    session.execute = _execute
    session.commit = AsyncMock()
    session.rollback = AsyncMock()

    async def _fake_fetch(url: str) -> dict[str, Any]:
        assert url == "https://example.com/page"
        return {"title": "Example", "og_image": "https://example.com/og.png"}

    with patch.object(destination_fetcher, "fetch_metadata", _fake_fetch):
        await update_link_metadata(link_id, session)  # type: ignore[arg-type]

    session.get.assert_awaited_once()
    assert len(executed) == 1
    # Inspect the UPDATE statement's bound values.
    compiled = executed[0].compile()
    params = compiled.params
    assert params["destination_title"] == "Example"
    assert params["destination_og_image"] == "https://example.com/og.png"
    session.commit.assert_awaited_once()


async def test_update_link_metadata_skips_when_fetch_returns_none() -> None:
    from uuid import uuid4

    from app.services.destination_fetcher import update_link_metadata

    link_id = uuid4()
    fake_link = SimpleNamespace(
        id=link_id,
        original_url="https://localhost/",
        destination_title=None,
        destination_og_image=None,
    )

    session = SimpleNamespace()
    session.get = AsyncMock(return_value=fake_link)
    session.execute = AsyncMock()
    session.commit = AsyncMock()
    session.rollback = AsyncMock()

    async def _fake_fetch(url: str) -> None:
        return None

    with patch.object(destination_fetcher, "fetch_metadata", _fake_fetch):
        await update_link_metadata(link_id, session)  # type: ignore[arg-type]

    session.execute.assert_not_called()
    session.commit.assert_not_called()


async def test_update_link_metadata_missing_link_is_noop() -> None:
    from uuid import uuid4

    from app.services.destination_fetcher import update_link_metadata

    session = SimpleNamespace()
    session.get = AsyncMock(return_value=None)
    session.execute = AsyncMock()
    session.commit = AsyncMock()
    session.rollback = AsyncMock()

    await update_link_metadata(uuid4(), session)  # type: ignore[arg-type]

    session.execute.assert_not_called()
    session.commit.assert_not_called()
