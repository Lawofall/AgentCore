"""drop multi-agent run_sessions table, conversations.delegate_mode, and assemblies.worker_* columns

Revision ID: f3a9d2e1c8b4
Revises: c2e8a4f6b1d9
Create Date: 2026-12-08 15:35:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "f3a9d2e1c8b4"
down_revision: str | Sequence[str] | None = "c2e8a4f6b1d9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_index("ix_run_sessions_updated", table_name="run_sessions")
    op.drop_index("ix_run_sessions_conversation_id", table_name="run_sessions")
    op.drop_table("run_sessions")

    op.drop_column("conversations", "delegate_mode")

    op.drop_constraint(
        "ck_llm_model_profiles_worker_origin", "assemblies", type_="check"
    )
    op.drop_column("assemblies", "worker_model")
    op.drop_column("assemblies", "worker_provider_id")
    op.drop_column("assemblies", "worker_origin")


def downgrade() -> None:
    op.add_column(
        "assemblies",
        sa.Column("worker_origin", sa.String(length=20), nullable=True),
    )
    op.add_column(
        "assemblies",
        sa.Column(
            "worker_provider_id", postgresql.UUID(as_uuid=False), nullable=True
        ),
    )
    op.add_column(
        "assemblies",
        sa.Column("worker_model", sa.String(length=200), nullable=True),
    )
    op.create_check_constraint(
        "ck_llm_model_profiles_worker_origin",
        "assemblies",
        "worker_origin is null or worker_origin in ('platform', 'byok')",
    )

    op.add_column(
        "conversations",
        sa.Column(
            "delegate_mode",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
    )

    op.create_table(
        "run_sessions",
        sa.Column("run_id", sa.String(length=128), nullable=False),
        sa.Column(
            "conversation_id", postgresql.UUID(as_uuid=False), nullable=False
        ),
        sa.Column(
            "spec",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "transcript",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "content",
            sa.Text(),
            server_default=sa.text("''"),
            nullable=False,
        ),
        sa.Column(
            "recall_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column("trace_id", sa.String(length=32), nullable=True),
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
        sa.ForeignKeyConstraint(
            ["conversation_id"],
            ["conversations.id"],
            name="fk_run_sessions_conversation_id",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("run_id"),
    )
    op.create_index(
        "ix_run_sessions_conversation_id",
        "run_sessions",
        ["conversation_id"],
        unique=False,
    )
    op.create_index(
        "ix_run_sessions_updated", "run_sessions", ["updated_at"], unique=False
    )
