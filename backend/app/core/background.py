"""Background tasks wired into FastAPI startup (spec §F11).

Currently the only job is the hourly badge evaluator: walk every user,
run the pure evaluator, and insert any newly-earned rows.  The spec calls
for ``simple asyncio.sleep(3600)`` scheduling, so that's exactly what we do
here — no Celery, no APScheduler, no extra deps.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.database import async_session, engine
from app.models.user import User
from app.services.badge_evaluator import award_badges

logger = logging.getLogger(__name__)

BADGE_LOOP_INTERVAL_SECONDS = 3600

# Module-level handle so tests / shutdown can cancel the task if they ever
# need to.  Starts out None; the on_startup handler populates it.
_badge_loop_task: Optional[asyncio.Task[None]] = None


async def _run_evaluator_for_all_users(
    sessionmaker: async_sessionmaker | None = None,
) -> None:
    """Iterate every user in the DB and run ``award_badges``.

    Each user gets its own session so an error on one row never poisons the
    whole loop — the wrapper logs + continues.
    """
    maker = sessionmaker or async_session
    async with maker() as session:
        user_ids = list(
            (await session.execute(select(User.id))).scalars()
        )

    for user_id in user_ids:
        try:
            async with maker() as session:
                await award_badges(user_id, session)
        except Exception:  # pragma: no cover — defensive
            logger.exception("badge evaluator failed for user_id=%s", user_id)


async def _badge_loop() -> None:
    """Infinite ``while True: sleep; evaluate`` loop."""
    # Skip the first sleep so the very first iteration runs immediately on
    # startup — useful after a migration that just seeded fresh DB state.
    while True:
        try:
            await _run_evaluator_for_all_users()
        except Exception:  # pragma: no cover
            logger.exception("badge evaluator loop iteration failed")
        await asyncio.sleep(BADGE_LOOP_INTERVAL_SECONDS)


def start_badge_evaluator_loop() -> None:
    """Kick off the hourly badge evaluator as a background task."""
    global _badge_loop_task
    if _badge_loop_task is not None and not _badge_loop_task.done():
        return
    loop = asyncio.get_event_loop()
    _badge_loop_task = loop.create_task(_badge_loop())


async def shutdown_badge_evaluator_loop() -> None:
    """Cancel the background task (called from FastAPI shutdown)."""
    global _badge_loop_task
    if _badge_loop_task is None:
        return
    _badge_loop_task.cancel()
    try:
        await _badge_loop_task
    except (asyncio.CancelledError, Exception):
        pass
    _badge_loop_task = None
