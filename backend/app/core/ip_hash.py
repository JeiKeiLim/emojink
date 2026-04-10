"""One-way privacy-preserving IP hash used by the reactions endpoint.

Spec §F10 / Iron Laws 15-16: raw client IPs must never be persisted. The
reactions table stores only ``ip_hash`` — the SHA-256 of ``ip + JWT_SECRET``.
The shared JWT secret acts as a pepper, so the hash is deterministic (enabling
the unique-constraint dedupe) but not reversible by an attacker who dumps the
table.
"""

from __future__ import annotations

from hashlib import sha256

from app.auth import JWT_SECRET


def hash_ip(ip: str) -> str:
    """Return ``sha256((ip + JWT_SECRET).encode()).hexdigest()``."""
    return sha256((ip + JWT_SECRET).encode()).hexdigest()
