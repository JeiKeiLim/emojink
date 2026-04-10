"""Pydantic schemas for user profile endpoints (spec §F8-F9)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Literal, Optional, TypeVar
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.emoji_set import EMOJI_SET

CURATED_EMOJI_SET: frozenset[str] = frozenset(EMOJI_SET)

ExpirationLiteral = Literal["never", "1h", "24h", "7d", "30d"]

DataT = TypeVar("DataT")


class Envelope(BaseModel, Generic[DataT]):
    """Standard response envelope: ``{"data": ..., "error": ...}``."""

    data: Optional[DataT] = None
    error: Optional[dict[str, Any]] = None


class BadgeSummary(BaseModel):
    slug: str
    name: str
    icon_emoji: str
    description: Optional[str] = None
    earned_at: datetime

    model_config = {"from_attributes": True}


class ProfileStats(BaseModel):
    link_count: int = 0
    total_clicks: int = 0


class ProfileRead(BaseModel):
    user_id: UUID
    username: Optional[str] = None
    display_name: Optional[str] = None
    bio: Optional[str] = None
    avatar_emoji: str
    is_public: bool
    default_expiration: ExpirationLiteral
    default_emoji_length: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class MyProfileRead(ProfileRead):
    """Authenticated ``GET /api/profiles/me`` shape.

    Extends :class:`ProfileRead` with the celebration flag so the response
    type matches what the endpoint returns (instead of a dict mutation).
    """

    newly_earned: list[str] = Field(default_factory=list)


class PublicProfileRead(BaseModel):
    user_id: UUID
    username: str
    display_name: Optional[str] = None
    bio: Optional[str] = None
    avatar_emoji: str
    stats: ProfileStats
    badges: list[BadgeSummary] = Field(default_factory=list)
    public_links: list[dict[str, Any]] = Field(default_factory=list)
    created_at: datetime


class ProfileUpdate(BaseModel):
    display_name: Optional[str] = Field(default=None, max_length=60)
    bio: Optional[str] = Field(default=None, max_length=280)
    avatar_emoji: Optional[str] = None
    is_public: Optional[bool] = None
    default_expiration: Optional[ExpirationLiteral] = None
    default_emoji_length: Optional[int] = Field(default=None, ge=2, le=5)

    @field_validator("display_name")
    @classmethod
    def _display_name_not_blank(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        stripped = v.strip()
        if not stripped:
            raise ValueError("display_name must not be blank")
        if len(stripped) > 60:
            raise ValueError("display_name must be 60 characters or fewer")
        return stripped

    @field_validator("bio")
    @classmethod
    def _bio_length(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        if len(v) > 280:
            raise ValueError("bio must be 280 characters or fewer")
        return v

    @field_validator("avatar_emoji")
    @classmethod
    def _avatar_in_curated_set(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        if v not in CURATED_EMOJI_SET:
            raise ValueError("avatar_emoji must be in the curated emoji set")
        return v


class UsernameClaim(BaseModel):
    username: str = Field(min_length=1, max_length=40)
