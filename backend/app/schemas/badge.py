"""Pydantic schemas for the badge endpoints (spec §F11)."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel


class EarnedBadge(BaseModel):
    slug: str
    name: str
    icon_emoji: str
    description: Optional[str] = None
    criteria_type: str
    threshold: int
    earned_at: datetime

    model_config = {"from_attributes": True}


class LockedBadge(BaseModel):
    slug: str
    name: str
    icon_emoji: str
    description: Optional[str] = None
    criteria_type: str
    threshold: int
    progress_current: int
    progress_percent: int  # clamped 0..99 — locked never hits 100

    model_config = {"from_attributes": True}


class BadgeCollection(BaseModel):
    earned: list[EarnedBadge]
    locked: list[LockedBadge]
