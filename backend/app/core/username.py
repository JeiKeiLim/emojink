"""Username validation: format regex + reserved-list lookup.

Spec §F8 / Iron Law 17: usernames must match ``^[a-z0-9_]{3,20}$`` and must not
collide with reserved slugs that the app or frontend routes need for itself.
Reserved enforcement lives here; DB-level UNIQUE enforcement lives on the
``user_profile.username`` column.
"""

from __future__ import annotations

import re

USERNAME_REGEX = re.compile(r"^[a-z0-9_]{3,20}$")

RESERVED_USERNAMES: frozenset[str] = frozenset(
    {
        "admin",
        "api",
        "p",
        "login",
        "signup",
        "trending",
        "about",
        "dashboard",
        "profile",
        "share",
        "me",
        "root",
        "www",
        "help",
        "support",
        "terms",
        "privacy",
    }
)


class UsernameError(ValueError):
    """Raised when a username fails format or reserved-list validation."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def validate_username(username: str) -> str:
    """Return the input username or raise ``UsernameError``.

    The regex is strict: no case-folding, no whitespace trimming. A client
    that wants to accept ``  Alice  `` must normalize before POSTing. We
    reject rather than coerce because case-variants would otherwise leak
    past the UNIQUE constraint in confusing ways.
    """
    if not isinstance(username, str):
        raise UsernameError("invalid_format", "Username must be a string")

    if not USERNAME_REGEX.match(username):
        raise UsernameError(
            "invalid_format",
            "Username must be 3-20 characters of lowercase letters, digits, or underscore",
        )

    if username in RESERVED_USERNAMES:
        raise UsernameError(
            "reserved",
            f"'{username}' is a reserved username",
        )

    return username


def is_reserved(username: str) -> bool:
    return username.strip().lower() in RESERVED_USERNAMES
