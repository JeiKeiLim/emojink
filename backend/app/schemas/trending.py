from datetime import datetime

from pydantic import BaseModel


class TrendingItemResponse(BaseModel):
    emoji_code: str
    click_count: int
    created_at: datetime
    top_reaction_emoji: str | None = None
    top_reaction_count: int = 0

    model_config = {"from_attributes": True}


class TrendingListResponse(BaseModel):
    items: list[TrendingItemResponse]
