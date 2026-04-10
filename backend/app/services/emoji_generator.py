"""Emoji code generation with collision-resistant uniqueness."""

import random

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.emoji_set import EMOJI_SET
from app.models.link import Link

MAX_LENGTH = 5
RETRIES_PER_LENGTH = 5


async def generate_emoji_code(db: AsyncSession) -> str:
    """Generate a unique emoji code, starting at length 2 and growing on collision."""
    for length in range(2, MAX_LENGTH + 1):
        for _ in range(RETRIES_PER_LENGTH):
            code = "".join(random.choices(EMOJI_SET, k=length))
            result = await db.execute(
                select(Link.id).where(Link.emoji_code == code).limit(1)
            )
            if result.scalar_one_or_none() is None:
                return code
    raise RuntimeError("Failed to generate unique emoji code after exhausting all lengths")
