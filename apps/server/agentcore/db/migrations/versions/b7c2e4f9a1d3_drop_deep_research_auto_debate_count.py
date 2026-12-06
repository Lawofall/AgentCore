"""drop conversations.deep_research_auto_debate_count

辩论室整块拆除后，auto-debate 计数与其全部读写方均已删除；该列不再有
任何生产者或消费者，随列一并清理。``deep_research_auto`` 旗标本身仍是
活的用户 API 字段，保留不动。

Revision ID: b7c2e4f9a1d3
Revises: a3f9d1c7e5b2
Create Date: 2026-12-07
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b7c2e4f9a1d3"
down_revision: str | None = "a3f9d1c7e5b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_column("conversations", "deep_research_auto_debate_count")


def downgrade() -> None:
    op.add_column(
        "conversations",
        sa.Column(
            "deep_research_auto_debate_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
    )
