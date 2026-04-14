"""links.created_with_max_reroll + user_profile.badges_last_seen_at

Revision ID: 20260410_02
Revises: 20260410_01
Create Date: 2026-04-10 00:00:00.000000

Adds:
- ``links.created_with_max_reroll``: flag the candidate-confirm handler
  (§F12 job-5) sets to TRUE when a link was persisted after all three rerolls
  were burned. The badge evaluator reads this to award "reroll-junkie", so the
  signal stays a function of DB state (harness iron law 13).
- ``user_profile.badges_last_seen_at``: timestamp of the last time
  ``GET /api/profiles/me`` read the user's badge list. The evaluator uses
  this to decide whether any freshly-awarded badge should fire the
  ``newly_earned`` celebration flag (§F11 evaluation bullet 3).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "20260410_02"
down_revision: Union[str, Sequence[str], None] = "20260410_01"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "links",
        sa.Column(
            "created_with_max_reroll",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("FALSE"),
        ),
    )
    op.add_column(
        "user_profile",
        sa.Column(
            "badges_last_seen_at",
            sa.TIMESTAMP(),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("user_profile", "badges_last_seen_at")
    op.drop_column("links", "created_with_max_reroll")
