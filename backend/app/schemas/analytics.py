from pydantic import BaseModel


class TimelineEntry(BaseModel):
    date: str
    clicks: int


class ReferrerEntry(BaseModel):
    name: str
    count: int
    percentage: float


class DeviceEntry(BaseModel):
    name: str
    count: int
    percentage: float


class CountryEntry(BaseModel):
    code: str
    count: int


class AnalyticsResponse(BaseModel):
    total_clicks: int
    clicks_today: int
    unique_countries: int
    timeline: list[TimelineEntry]
    referrers: list[ReferrerEntry]
    devices: list[DeviceEntry]
    countries: list[CountryEntry]
