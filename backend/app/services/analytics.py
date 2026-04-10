"""Analytics click event logging service."""

import uuid

from fastapi import Request

from app.database import async_session
from app.models.click_event import ClickEvent


async def log_click_event(
    link_id: uuid.UUID,
    ip_address: str | None,
    user_agent: str | None,
    referrer: str | None,
) -> None:
    """Record a click event with IP, user-agent, and referrer.

    Creates its own database session since this runs as a BackgroundTask
    after the response has been sent (the request-scoped session is closed).
    """
    async with async_session() as db:
        click_event = ClickEvent(
            link_id=link_id,
            ip_address=ip_address,
            user_agent=user_agent,
            referrer=referrer,
        )
        db.add(click_event)
        await db.commit()
