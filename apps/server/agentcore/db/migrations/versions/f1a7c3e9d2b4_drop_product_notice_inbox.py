"""Drop product_notices inbox surface and card_template fields.

Revision ID: f1a7c3e9d2b4
Revises: e4c9b2d7f1a6
Create Date: 2026-12-08 14:55:00.000000

The sidebar 通知 inbox page is removed; product notices now live only on the
top bar ``banner`` (with an inline detail dialog when ``body`` is non-empty)
and the login-once ``modal``.

- Archive any published ``surface='inbox'`` rows before rewriting their
  surface so historical inbox-only announcements do not suddenly pop up as
  banners.
- Narrow ``ck_product_notices_surface`` to ``('banner', 'modal')``.
- Drop the inbox-only ``card_template`` / ``summary`` / ``cover_url`` columns
  and ``ck_product_notices_card_template``.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f1a7c3e9d2b4"
down_revision: str | None = "e4c9b2d7f1a6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "UPDATE product_notices SET status = 'archived' "
        "WHERE surface = 'inbox' AND status = 'published'"
    )
    op.execute(
        "UPDATE product_notices SET surface = 'banner' "
        "WHERE surface IN ('both', 'inbox')"
    )
    op.drop_constraint("ck_product_notices_surface", "product_notices", type_="check")
    op.create_check_constraint(
        "ck_product_notices_surface",
        "product_notices",
        "surface in ('banner', 'modal')",
    )
    op.drop_constraint(
        "ck_product_notices_card_template", "product_notices", type_="check"
    )
    op.drop_column("product_notices", "cover_url")
    op.drop_column("product_notices", "summary")
    op.drop_column("product_notices", "card_template")


def downgrade() -> None:
    op.add_column(
        "product_notices",
        sa.Column(
            "card_template",
            sa.String(length=32),
            server_default=sa.text("'service'"),
            nullable=False,
        ),
    )
    op.add_column(
        "product_notices",
        sa.Column("summary", sa.Text(), nullable=True),
    )
    op.add_column(
        "product_notices",
        sa.Column("cover_url", sa.String(length=2000), nullable=True),
    )
    op.create_check_constraint(
        "ck_product_notices_card_template",
        "product_notices",
        "card_template in ('service', 'article')",
    )
    op.drop_constraint("ck_product_notices_surface", "product_notices", type_="check")
    op.create_check_constraint(
        "ck_product_notices_surface",
        "product_notices",
        "surface in ('banner', 'inbox', 'both', 'modal')",
    )
