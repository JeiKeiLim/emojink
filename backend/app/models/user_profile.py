import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class UserProfile(Base):
    __tablename__ = "user_profile"
    __table_args__ = (UniqueConstraint("username", name="uq_user_profile_username"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    )
    username: Mapped[str | None] = mapped_column(String(20), nullable=True)
    display_name: Mapped[str | None] = mapped_column(String(60), nullable=True)
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    avatar_emoji: Mapped[str] = mapped_column(
        String(10), nullable=False, server_default="🎉"
    )
    is_public: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default="true"
    )
    default_expiration: Mapped[str] = mapped_column(
        String(10), nullable=False, server_default="never"
    )
    default_emoji_length: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="2"
    )
    created_at: Mapped[datetime] = mapped_column(
        nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        nullable=False, server_default=func.now()
    )
    badges_last_seen_at: Mapped[datetime | None] = mapped_column(nullable=True)
