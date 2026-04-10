import re
from datetime import date, datetime, timedelta

from sqlalchemy import func, select, cast, Date
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.click_event import ClickEvent


async def get_total_clicks(db: AsyncSession, link_id) -> int:
    result = await db.execute(
        select(func.count()).where(ClickEvent.link_id == link_id)
    )
    return result.scalar() or 0


async def get_clicks_today(db: AsyncSession, link_id) -> int:
    today_start = datetime.utcnow().replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    result = await db.execute(
        select(func.count()).where(
            ClickEvent.link_id == link_id,
            ClickEvent.clicked_at >= today_start,
        )
    )
    return result.scalar() or 0


async def get_unique_countries(db: AsyncSession, link_id) -> int:
    result = await db.execute(
        select(func.count(func.distinct(ClickEvent.country))).where(
            ClickEvent.link_id == link_id,
            ClickEvent.country.isnot(None),
        )
    )
    return result.scalar() or 0


async def get_timeline(db: AsyncSession, link_id) -> list[dict]:
    seven_days_ago = datetime.utcnow() - timedelta(days=7)
    result = await db.execute(
        select(
            cast(ClickEvent.clicked_at, Date).label("day"),
            func.count().label("clicks"),
        )
        .where(
            ClickEvent.link_id == link_id,
            ClickEvent.clicked_at >= seven_days_ago,
        )
        .group_by("day")
        .order_by("day")
    )
    rows = {row.day: row.clicks for row in result.all()}

    timeline = []
    for i in range(7, -1, -1):
        d = date.today() - timedelta(days=i)
        timeline.append({"date": d.isoformat(), "clicks": rows.get(d, 0)})
    return timeline


def _classify_referrer(referrer: str | None) -> str:
    if not referrer:
        return "Direct"
    r = referrer.lower()
    if "twitter.com" in r or "t.co" in r or "x.com" in r:
        return "Twitter"
    if "facebook.com" in r or "fb.com" in r:
        return "Facebook"
    if "slack.com" in r:
        return "Slack"
    if "linkedin.com" in r:
        return "LinkedIn"
    if "reddit.com" in r:
        return "Reddit"
    return "Other"


async def get_referrers(db: AsyncSession, link_id) -> list[dict]:
    result = await db.execute(
        select(ClickEvent.referrer).where(ClickEvent.link_id == link_id)
    )
    rows = result.scalars().all()
    total = len(rows)
    if total == 0:
        return []

    counts: dict[str, int] = {}
    for ref in rows:
        name = _classify_referrer(ref)
        counts[name] = counts.get(name, 0) + 1

    sorted_refs = sorted(counts.items(), key=lambda x: x[1], reverse=True)[:10]
    return [
        {
            "name": name,
            "count": count,
            "percentage": round(count / total * 100, 1),
        }
        for name, count in sorted_refs
    ]


_MOBILE_RE = re.compile(r"(iPhone|Android.*Mobile|iPod|Windows Phone)", re.IGNORECASE)
_TABLET_RE = re.compile(r"(iPad|Android(?!.*Mobile)|Tablet)", re.IGNORECASE)


def _classify_device(user_agent: str | None) -> str:
    if not user_agent:
        return "Unknown"
    if _MOBILE_RE.search(user_agent):
        return "Mobile"
    if _TABLET_RE.search(user_agent):
        return "Tablet"
    return "Desktop"


async def get_devices(db: AsyncSession, link_id) -> list[dict]:
    result = await db.execute(
        select(ClickEvent.user_agent).where(ClickEvent.link_id == link_id)
    )
    rows = result.scalars().all()
    total = len(rows)
    if total == 0:
        return []

    counts: dict[str, int] = {}
    for ua in rows:
        name = _classify_device(ua)
        counts[name] = counts.get(name, 0) + 1

    sorted_devices = sorted(counts.items(), key=lambda x: x[1], reverse=True)
    return [
        {
            "name": name,
            "count": count,
            "percentage": round(count / total * 100, 1),
        }
        for name, count in sorted_devices
    ]


async def get_countries(db: AsyncSession, link_id) -> list[dict]:
    result = await db.execute(
        select(
            ClickEvent.country,
            func.count().label("count"),
        )
        .where(
            ClickEvent.link_id == link_id,
            ClickEvent.country.isnot(None),
        )
        .group_by(ClickEvent.country)
        .order_by(func.count().desc())
        .limit(10)
    )
    return [{"code": row.country, "count": row.count} for row in result.all()]
