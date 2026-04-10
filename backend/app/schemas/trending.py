from datetime import datetime

from pydantic import BaseModel


class TrendingItemResponse(BaseModel):
    emoji_code: str
    click_count: int
    created_at: datetime

    model_config = {"from_attributes": True}


class TrendingListResponse(BaseModel):
    items: list[TrendingItemResponse]
