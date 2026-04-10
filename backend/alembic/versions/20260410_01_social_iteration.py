"""social_iteration

Revision ID: 20260410_01
Revises: 92ea933d8176
Create Date: 2026-04-10 00:00:00.000000

Emojink v2 social iteration schema:
- user_profile (1:1 with users, backfilled for existing users)
- reactions (per-link emoji reactions, ip_hash deduped)
- badges + user_badges (seeded with 10 canonical badges)
- links.destination_title, links.destination_og_image for OG previews
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = "20260410_01"
down_revision: Union[str, Sequence[str], None] = "92ea933d8176"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


SEED_BADGES = [
    # (slug, name, icon_emoji, criteria_type, threshold, description)
    ("first-link", "First Link", "🎉", "link_count", 1,
     "Created your very first Emojink — welcome to the party!"),
    ("century-club", "Century Club", "💯", "link_clicks_single", 100,
     "One of your links crossed 100 clicks."),
    ("viral", "Viral", "🦠", "link_clicks_single", 1000,
     "One of your links crossed 1,000 clicks — it's spreading!"),
    ("mega-viral", "Mega Viral", "🚀", "link_clicks_single", 10000,
     "One of your links crossed 10,000 clicks — to the moon."),
    ("collector", "Collector", "📚", "link_count", 50,
     "Created 50 links. You're building a library."),
    ("hoarder", "Hoarder", "🏰", "link_count", 500,
     "Created 500 links. Emoji castle unlocked."),
    ("reaction-magnet", "Reaction Magnet", "🧲", "reaction_count_single", 50,
     "One of your links collected 50 reactions."),
    ("crowd-pleaser", "Crowd Pleaser", "🎪", "reaction_count_single", 500,
     "One of your links collected 500 reactions — the crowd loves you."),
    ("reroll-junkie", "Re-roll Junkie", "🎲", "reroll_maxed", 1,
     "Used all 3 re-rolls on a single link. Worth it."),
    ("traffic-god", "Traffic God", "🌊", "link_clicks_total", 100000,
     "Your links have collectively received 100,000 clicks."),
]


def upgrade() -> None:
    """Upgrade schema."""
    # --- links: OG metadata columns ---
    op.add_column(
        "links",
        sa.Column("destination_title", sa.Text(), nullable=True),
    )
    op.add_column(
        "links",
        sa.Column("destination_og_image", sa.Text(), nullable=True),
    )

    # --- user_profile ---
    op.create_table(
        "user_profile",
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("username", sa.String(20), nullable=True),
        sa.Column("display_name", sa.String(60), nullable=True),
        sa.Column("bio", sa.Text(), nullable=True),
        sa.Column(
            "avatar_emoji",
            sa.String(10),
            nullable=False,
            server_default="🎉",
        ),
        sa.Column(
            "is_public",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("TRUE"),
        ),
        sa.Column(
            "default_expiration",
            sa.String(10),
            nullable=False,
            server_default="never",
        ),
        sa.Column(
            "default_emoji_length",
            sa.Integer(),
            nullable=False,
            server_default="2",
        ),
        sa.Column(
            "created_at",
            sa.TIMESTAMP(),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.TIMESTAMP(),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("username", name="uq_user_profile_username"),
    )
    op.create_index(
        "ix_user_profile_username", "user_profile", ["username"], unique=True
    )

    # Backfill user_profile rows for existing users with defaults.
    op.execute(
        """
        INSERT INTO user_profile (user_id, avatar_emoji, is_public,
                                  default_expiration, default_emoji_length,
                                  created_at, updated_at)
        SELECT id, '🎉', TRUE, 'never', 2, NOW(), NOW()
        FROM users
        WHERE id NOT IN (SELECT user_id FROM user_profile)
        """
    )

    # --- reactions ---
    op.create_table(
        "reactions",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "link_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("links.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("emoji", sa.String(10), nullable=False),
        sa.Column("ip_hash", sa.String(64), nullable=False),
        sa.Column(
            "created_at",
            sa.TIMESTAMP(),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ux_reactions_link_emoji_iphash",
        "reactions",
        ["link_id", "emoji", "ip_hash"],
        unique=True,
    )
    op.create_index("ix_reactions_link_id", "reactions", ["link_id"])

    # --- badges ---
    op.create_table(
        "badges",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("slug", sa.String(40), nullable=False),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("icon_emoji", sa.String(10), nullable=False),
        # Spec says VARCHAR(20) but `reaction_count_single` is 21 chars;
        # widen to 30 so every canonical criteria_type fits.
        sa.Column("criteria_type", sa.String(30), nullable=False),
        sa.Column("threshold", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.TIMESTAMP(),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("slug", name="uq_badges_slug"),
    )
    op.create_index("ix_badges_slug", "badges", ["slug"], unique=True)

    # Seed the 10 canonical badges.
    badges_table = sa.table(
        "badges",
        sa.column("slug", sa.String),
        sa.column("name", sa.String),
        sa.column("description", sa.Text),
        sa.column("icon_emoji", sa.String),
        sa.column("criteria_type", sa.String),
        sa.column("threshold", sa.Integer),
    )
    op.bulk_insert(
        badges_table,
        [
            {
                "slug": slug,
                "name": name,
                "description": description,
                "icon_emoji": icon,
                "criteria_type": criteria,
                "threshold": threshold,
            }
            for slug, name, icon, criteria, threshold, description in SEED_BADGES
        ],
    )

    # --- user_badges ---
    op.create_table(
        "user_badges",
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "badge_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("badges.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "earned_at",
            sa.TIMESTAMP(),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.PrimaryKeyConstraint("user_id", "badge_id", name="pk_user_badges"),
    )
    op.create_index("ix_user_badges_user_id", "user_badges", ["user_id"])
    op.create_index("ix_user_badges_badge_id", "user_badges", ["badge_id"])


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_user_badges_badge_id", table_name="user_badges")
    op.drop_index("ix_user_badges_user_id", table_name="user_badges")
    op.drop_table("user_badges")

    op.drop_index("ix_badges_slug", table_name="badges")
    op.drop_table("badges")

    op.drop_index("ix_reactions_link_id", table_name="reactions")
    op.drop_index("ux_reactions_link_emoji_iphash", table_name="reactions")
    op.drop_table("reactions")

    op.drop_index("ix_user_profile_username", table_name="user_profile")
    op.drop_table("user_profile")

    op.drop_column("links", "destination_og_image")
    op.drop_column("links", "destination_title")
