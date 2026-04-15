"""Destination metadata fetcher with SSRF guard (spec §F4, scenarios A6/A7).

Implements harness iron laws 11 and 12:
- Law 11: DNS-resolved IP blocklist — loopback, private, link-local, unspecified,
  multicast, and reserved addresses are rejected BEFORE any HTTP request is
  issued, blocking 127.0.0.1-style SSRF.
  Note: a single-lookup guard does not defeat DNS rebinding; a follow-up will
  pin the validated IP in the outbound request.
- Law 12: hard limits — 5s timeout, 512KB streamed body cap, polite UA.

Every failure mode collapses to ``None`` so the caller (a background task)
never raises into the request path.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import socket
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

import httpx
from selectolax.parser import HTMLParser
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.link import Link

logger = logging.getLogger(__name__)

# Hard limits — see iron law 12.
MAX_BYTES = 524_288  # 512 KB
REQUEST_TIMEOUT = 5.0
MAX_REDIRECTS = 5
USER_AGENT = "Emojink/2.0 (+https://github.com/emojink/emojink)"
TITLE_MAX_CHARS = 200

# SSRF blocklist — see iron law 11 and scenario A6.
_BLOCKED_NETWORKS: tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...] = (
    ipaddress.ip_network("0.0.0.0/8"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
)


def _is_blocked_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return True
    if ip.is_unspecified or ip.is_multicast or ip.is_reserved:
        return True
    return any(ip in net for net in _BLOCKED_NETWORKS)


async def _resolve_and_check(hostname: str) -> bool:
    """Resolve ``hostname`` and return True if ALL resolved IPs are safe.

    Returns False if any resolved address hits the blocklist (fail-closed),
    or if resolution itself fails. DNS is dispatched via ``run_in_executor``
    so the blocking ``socket.gethostbyname_ex`` call never freezes the loop.
    """
    loop = asyncio.get_running_loop()
    try:
        _, _, addrs = await loop.run_in_executor(
            None, socket.gethostbyname_ex, hostname
        )
    except (socket.gaierror, socket.herror, OSError):
        return False
    if not addrs:
        return False
    for addr in addrs:
        if _is_blocked_ip(addr):
            return False
    return True


async def fetch_metadata(url: str) -> dict[str, Any] | None:
    """Fetch ``url`` and return ``{"title", "og_image"}`` or ``None`` on failure.

    Catches every exception — the caller is a background task and must never
    observe a raised error.
    """
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https"):
            return None
        hostname = parsed.hostname
        if not hostname:
            return None
        if not await _resolve_and_check(hostname):
            logger.info("destination_fetcher: blocked hostname %s", hostname)
            return None

        headers = {"User-Agent": USER_AGENT}
        async with httpx.AsyncClient(
            timeout=REQUEST_TIMEOUT,
            follow_redirects=True,
            max_redirects=MAX_REDIRECTS,
            headers=headers,
        ) as client:
            async with client.stream("GET", url) as response:
                if response.status_code >= 400:
                    return None
                content_type = response.headers.get("content-type", "")
                if "html" not in content_type.lower():
                    return None

                chunks: list[bytes] = []
                total = 0
                async for chunk in response.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_BYTES:
                        return None
                    chunks.append(chunk)
                body = b"".join(chunks)

        try:
            html = body.decode("utf-8", errors="replace")
        except Exception:
            return None

        tree = HTMLParser(html)

        title: str | None = None
        title_node = tree.css_first("title")
        if title_node is not None:
            raw_title = title_node.text(strip=True) or ""
            if raw_title:
                title = raw_title[:TITLE_MAX_CHARS]

        og_image: str | None = None
        for meta in tree.css("meta"):
            prop = meta.attributes.get("property") or meta.attributes.get("name")
            if prop and prop.lower() == "og:image":
                content = meta.attributes.get("content")
                if content:
                    og_image = content.strip() or None
                break

        return {"title": title, "og_image": og_image}
    except Exception as exc:  # noqa: BLE001 — background task, must not raise
        logger.info("destination_fetcher: fetch failed for %s: %s", url, exc)
        return None


async def update_link_metadata(link_id: UUID, session: AsyncSession) -> None:
    """Background-task helper: fetch the link's URL and persist metadata.

    Called as a FastAPI ``BackgroundTask`` from the candidate-confirm flow.
    Swallows every error — a failed metadata fetch must never disrupt link
    creation (spec §F4: "Never blocks link creation").
    """
    try:
        link = await session.get(Link, link_id)
        if link is None:
            return
        metadata = await fetch_metadata(link.original_url)
        if metadata is None:
            return
        await session.execute(
            update(Link)
            .where(Link.id == link_id)
            .values(
                destination_title=metadata.get("title"),
                destination_og_image=metadata.get("og_image"),
            )
        )
        await session.commit()
    except Exception as exc:  # noqa: BLE001
        logger.info("update_link_metadata failed for %s: %s", link_id, exc)
        try:
            await session.rollback()
        except Exception:  # noqa: BLE001
            pass
