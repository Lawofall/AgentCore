"""Drop legacy handoff_jobs table.

Revision ID: c2e8a4f6b1d9
Revises: f1a7c3e9d2b4
Create Date: 2026-12-08 15:12:00.000000

Legacy local→cloud asynchronous handoff jobs (P2e) have been retired in favour
of direct cloud desks + Diff merge landing. Drop the unused ``handoff_jobs``
table and keep read-side ``Conversation.mode != 'handoff'`` filtering so any
historical hidden host rows never surface in the sidebar.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c2e8a4f6b1d9"
down_revision: str | None = "f1a7c3e9d2b4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_table("handoff_jobs")


def downgrade() -> None:
    op.create_table(
        "handoff_jobs",
        sa.Column("id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("user_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column(
            "source_conversation_id",
            postgresql.UUID(as_uuid=False),
            nullable=False,
        ),
        sa.Column(
            "job_conversation_id",
            postgresql.UUID(as_uuid=False),
            nullable=False,
        ),
        sa.Column("base_snapshot_id", sa.String(length=100), nullable=False),
        sa.Column("result_snapshot_id", sa.String(length=100), nullable=True),
        sa.Column("task", sa.Text(), nullable=False),
        sa.Column(
            "status",
            sa.String(length=20),
            server_default=sa.text("'pending'"),
            nullable=False,
        ),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "status in ('pending', 'running', 'succeeded', 'failed', 'applied', 'discarded')",
            name="ck_handoff_jobs_status",
        ),
        sa.ForeignKeyConstraint(
            ["source_conversation_id"],
            ["conversations.id"],
            name="fk_handoff_jobs_source_conversation_id",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["job_conversation_id"],
            ["conversations.id"],
            name="fk_handoff_jobs_job_conversation_id",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_handoff_jobs_user_id", "handoff_jobs", ["user_id"])
    op.create_index(
        "ix_handoff_jobs_job_conversation_id",
        "handoff_jobs",
        ["job_conversation_id"],
    )
    op.create_index(
        "ix_handoff_jobs_source_created",
        "handoff_jobs",
        ["source_conversation_id", "created_at"],
    )
