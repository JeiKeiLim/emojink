"""Reaction request/response schemas (spec §F10)."""

from __future__ import annotations

from pydantic import BaseModel, Field

CANONICAL_REACTION_EMOJIS: tuple[str, ...] = ("🔥", "😍", "🤯", "💯", "🎯")


class ReactionCreate(BaseModel):
    emoji: str = Field(..., min_length=1, max_length=10)


ReactionCounts = dict[str, int]
