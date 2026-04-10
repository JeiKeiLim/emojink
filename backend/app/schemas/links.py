"""Pydantic schemas for link endpoints."""

from datetime import datetime
from typing import Literal, Optional
from uuid import UUID

from pydantic import BaseModel, HttpUrl


class CreateLinkRequest(BaseModel):
    url: HttpUrl
    expiration: Optional[Literal["1h", "24h", "7d", "30d"]] = None


class LinkResponse(BaseModel):
    id: UUID
    emoji_code: str
    original_url: str
    click_count: int = 0
    expires_at: Optional[datetime]
    created_at: datetime

    model_config = {"from_attributes": True}


class LinkListResponse(BaseModel):
    links: list[LinkResponse]
