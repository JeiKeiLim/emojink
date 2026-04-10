"""Badge evaluator (spec §F11).

The core entrypoint is :func:`evaluate_badges` — a pure function of DB state.
It reads from ``users``/``links``/``reactions`` and returns the set of badge
slugs the given user has currently earned.  The function never touches client
input; awards are derived exclusively from server-authoritative tables, which
satisfies harness iron law 13 ("server is the source of truth").

Two thin wrappers sit on top of the pure evaluator:

- :func:`award_badges` runs the evaluator, inserts any newly-earned rows into
  ``user_badges`` (idempotent via ON CONFLICT DO NOTHING), and returns the set
  of *newly* awarded slugs for the current call.
- :func:`collect_progress` returns the full ``{earned, locked}`` payload for
  the public ``GET /api/users/{user_id}/badges`` endpoint — locked entries
  include the current progress (e.g. ``67/100``).
"""
from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.badge import Badge
from app.models.link import Link
from app.models.reaction import Reaction
from app.models.user_badge import UserBadge


# --------------------------------------------------------------------------- #
# Criteria stats — pure snapshot of DB state for one user.
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class UserStats:
    link_count: int
    link_clicks_total: int
    link_clicks_single: int  # MAX click_count on any owned link
    reaction_count_single: int  # MAX reaction-count on any owned link
    reroll_maxed: bool  # any owned link flagged by candidate/confirm

    def value_for(self, criteria_type: str) -> int:
        """Map a criteria type to its comparable integer value."""
        if criteria_type == "link_count":
            return self.link_count
        if criteria_type == "link_clicks_total":
            return self.link_clicks_total
        if criteria_type == "link_clicks_single":
            return self.link_clicks_single
        if criteria_type == "reaction_count_single":
            return self.reaction_count_single
        if criteria_type == "reroll_maxed":
            return 1 if self.reroll_maxed else 0
        # Unknown criteria — treat as never satisfied.
        return 0


async def _load_stats(user_id: UUID, db: AsyncSession) -> UserStats:
    """Read the DB snapshot used by every criteria comparison."""
    # link_count + link_clicks_total + link_clicks_single + reroll_maxed
    link_row = (
        await db.execute(
            select(
                func.count(Link.id),
                func.coalesce(func.sum(Link.click_count), 0),
                func.coalesce(func.max(Link.click_count), 0),
                func.coalesce(
                    func.bool_or(Link.created_with_max_reroll), False
                ),
            ).where(Link.user_id == user_id)
        )
    ).one()
    link_count, clicks_total, clicks_single, reroll_maxed = link_row

    # reaction_count_single: MAX of per-link reaction counts.
    per_link_reactions = (
        select(func.count(Reaction.id).label("rcount"))
        .join(Link, Link.id == Reaction.link_id)
        .where(Link.user_id == user_id)
        .group_by(Reaction.link_id)
        .subquery()
    )
    rx_row = (
        await db.execute(
            select(func.coalesce(func.max(per_link_reactions.c.rcount), 0))
        )
    ).scalar_one()

    return UserStats(
        link_count=int(link_count or 0),
        link_clicks_total=int(clicks_total or 0),
        link_clicks_single=int(clicks_single or 0),
        reaction_count_single=int(rx_row or 0),
        reroll_maxed=bool(reroll_maxed),
    )


async def _load_badges(db: AsyncSession) -> list[Badge]:
    return list(
        (await db.execute(select(Badge).order_by(Badge.threshold))).scalars()
    )


# --------------------------------------------------------------------------- #
# Pure evaluator
# --------------------------------------------------------------------------- #


async def evaluate_badges(
    user_id: UUID, db_session: AsyncSession
) -> set[str]:
    """Return the set of badge slugs the user currently qualifies for.

    Pure function of DB state: it does **not** read request context, session
    cookies, cache, or any client-supplied argument beyond ``user_id``. Called
    both from the periodic background task and on-demand from request
    handlers.
    """
    stats = await _load_stats(user_id, db_session)
    badges = await _load_badges(db_session)
    return {
        b.slug for b in badges if stats.value_for(b.criteria_type) >= b.threshold
    }


# --------------------------------------------------------------------------- #
# Persistence wrapper
# --------------------------------------------------------------------------- #


async def award_badges(
    user_id: UUID, db: AsyncSession
) -> set[str]:
    """Evaluate + persist — returns the set of *newly* awarded slugs.

    Idempotent: repeat calls never produce duplicate ``user_badges`` rows
    because the insert is ``ON CONFLICT DO NOTHING``.  Returns only the
    slugs that were not already in the table before this call.
    """
    qualified = await evaluate_badges(user_id, db)
    if not qualified:
        return set()

    badges = await _load_badges(db)
    slug_to_id = {b.slug: b.id for b in badges}

    already = set(
        (
            await db.execute(
                select(Badge.slug)
                .join(UserBadge, UserBadge.badge_id == Badge.id)
                .where(UserBadge.user_id == user_id)
            )
        ).scalars()
    )

    new_slugs = qualified - already
    if not new_slugs:
        return set()

    stmt = pg_insert(UserBadge).values(
        [
            {"user_id": user_id, "badge_id": slug_to_id[slug]}
            for slug in new_slugs
        ]
    )
    # Guard against races: if another request inserted the same row between
    # the SELECT and the INSERT, swallow the conflict rather than 500'ing.
    stmt = stmt.on_conflict_do_nothing(
        index_elements=["user_id", "badge_id"]
    )
    await db.execute(stmt)
    await db.commit()
    return new_slugs


# --------------------------------------------------------------------------- #
# Read helper for /api/users/{id}/badges
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class BadgeProgress:
    badge: Badge
    current: int
    earned: bool


async def collect_progress(
    user_id: UUID, db: AsyncSession
) -> tuple[list[BadgeProgress], list[BadgeProgress]]:
    """Return ``(earned, locked)`` progress rows for the given user."""
    stats = await _load_stats(user_id, db)
    badges = await _load_badges(db)

    earned_slugs = set(
        (
            await db.execute(
                select(Badge.slug)
                .join(UserBadge, UserBadge.badge_id == Badge.id)
                .where(UserBadge.user_id == user_id)
            )
        ).scalars()
    )

    earned: list[BadgeProgress] = []
    locked: list[BadgeProgress] = []
    for b in badges:
        current = stats.value_for(b.criteria_type)
        if b.slug in earned_slugs:
            earned.append(BadgeProgress(badge=b, current=current, earned=True))
        else:
            locked.append(BadgeProgress(badge=b, current=current, earned=False))
    return earned, locked
