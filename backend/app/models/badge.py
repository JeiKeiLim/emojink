"""Badge model (spec §F11).

Seeded in migration ``20260410_01_social_iteration`` with the 10 canonical
badges. ``criteria_type`` drives the evaluator dispatch in
``app.services.badge_evaluator``.
"""
from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class Badge(Base):
    __tablename__ = "badges"
    __table_args__ = (
        UniqueConstraint("slug", name="uq_badges_slug"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    slug: Mapped[str] = mapped_column(String(40), nullable=False)
    name: Mapped[str] = mapped_column(String(60), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    icon_emoji: Mapped[str] = mapped_column(String(10), nullable=False)
    criteria_type: Mapped[str] = mapped_column(String(30), nullable=False)
    threshold: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        nullable=False, server_default=func.now()
    )


# Re-export so legacy `from app.models.badge import UserBadge` keeps working.
from app.models.user_badge import UserBadge  # noqa: E402,F401
