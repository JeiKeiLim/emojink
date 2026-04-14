"""Emoji code generation with collision-resistant uniqueness."""

import random

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.emoji_set import EMOJI_SET
from app.models.link import Link

MIN_LENGTH = 2
MAX_LENGTH = 5
RETRIES_PER_LENGTH = 5


async def generate_emoji_code(
    db: AsyncSession, preferred_length: int | None = None
) -> str:
    """Generate a unique emoji code.

    Starts at ``preferred_length`` (clamped to ``[MIN_LENGTH, MAX_LENGTH]``),
    falling back to longer codes on collision. Callers that don't have a user
    preference pass ``None`` and get the legacy "start at 2" behaviour.
    """
    start = MIN_LENGTH
    if preferred_length is not None:
        start = max(MIN_LENGTH, min(MAX_LENGTH, int(preferred_length)))
    for length in range(start, MAX_LENGTH + 1):
        for _ in range(RETRIES_PER_LENGTH):
            code = "".join(random.choices(EMOJI_SET, k=length))
            result = await db.execute(
                select(Link.id).where(Link.emoji_code == code).limit(1)
            )
            if result.scalar_one_or_none() is None:
                return code
    raise RuntimeError(
        "Failed to generate unique emoji code after exhausting all lengths"
    )
