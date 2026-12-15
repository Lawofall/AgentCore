"""Cost ledger: one table (``CostCall``), aggregated on read.

``cost_calls`` is the authority for every LLM spend line **and** the only ledger
table — the per-run view product surfaces (工资单 / 仪表盘 / 配额 SUM) read is a
``GROUP BY run_id`` over these rows, so there is no second copy to keep in sync.
``persona`` holds the human-facing role label (调研员 / CEO / …) so payroll can
group beyond the structural captain/member bucket. Old rows may lack persona —
read side tolerates missing fields (no backfill).

``agent_id`` is nullable: an **account-level** spend
line (AI 改写, ``role=assist``) belongs to no conversation. Such a row is real
money and must be visible, so it SUMs into the
account windows (用量页 / 仪表盘 / 配额) while every conversation-scoped read
filters it out by construction (see 成本配额与计费 §三).

``CostLedgerOutbox`` is the shared DB durable queue (G5 mid-term) drained with
``FOR UPDATE SKIP LOCKED`` so every API worker can self-drain.
"""

from datetime import datetime

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    Index,
    Integer,
    String,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from agentcore.db.base import Base

from ._helpers import _new_uuid

_ROLE_CHECK = "role in ('captain', 'member', 'arena', 'title', 'memory', 'vision', 'assist')"
_OUTBOX_STATUS_CHECK = "status in ('pending', 'corrupt')"


class CostCall(Base):
    """One LLM call's priced detail line — the billing authority.

    Multiple calls share a ``run_id``; their per-run view is folded at read time
    (``run_cost_from_calls``), not stored. Idempotent by ``call_id`` (UNIQUE +
    ON CONFLICT DO NOTHING); a run billed as one lump with no per-call detail
    lands a single row whose ``call_id`` ends in ``#summary``.
    """

    __tablename__ = "cost_calls"
    __table_args__ = (
        CheckConstraint(_ROLE_CHECK, name="ck_cost_calls_role"),
        Index("ix_cost_calls_user_created", "user_id", "created_at"),
        Index("ix_cost_calls_message", "message_id"),
        Index("ix_cost_calls_run", "run_id"),
        Index(
            "ix_cost_calls_platform_credential_created",
            "platform_credential_id",
            "created_at",
            postgresql_where=text("platform_credential_id IS NOT NULL"),
        ),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), index=True)
    agent_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), nullable=True, index=True
    )
    message_id: Mapped[str | None] = mapped_column(PG_UUID(as_uuid=False), nullable=True)
    call_id: Mapped[str] = mapped_column(String(128), unique=True)
    run_id: Mapped[str] = mapped_column(String(128))
    parent_run_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    actor_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    role: Mapped[str] = mapped_column(String(20))
    persona: Mapped[str | None] = mapped_column(String(128), nullable=True)
    model: Mapped[str] = mapped_column(String(50))
    tokens: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))
    cost: Mapped[dict] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))
    cost_total_nano: Mapped[int] = mapped_column(BigInteger, default=0, server_default=text("0"))
    currency: Mapped[str] = mapped_column(String(8), default="CNY", server_default=text("'USD'"))
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    trace_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    # Platform-pool member (alias or stable hash). NULL on BYOK / vendor / pre-column rows.
    # Logs + this column only — never user-visible SSE error context.
    platform_credential_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


class CostLedgerOutbox(Base):
    """Shared durable outbox for ``cost_calls`` ledger writes.

    Enqueue inserts a ``pending`` row (telemetry pool). Drain claims with
    ``FOR UPDATE SKIP LOCKED``, writes the ledger sink, then deletes the row
    (at-least-once; ``call_id`` UNIQUE on the sink).
    """

    __tablename__ = "cost_ledger_outbox"
    __table_args__ = (
        CheckConstraint(_OUTBOX_STATUS_CHECK, name="ck_cost_ledger_outbox_status"),
        Index(
            "ix_cost_ledger_outbox_pending_created",
            "created_at",
            postgresql_where=text("status = 'pending'"),
        ),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), nullable=False)
    agent_id: Mapped[str | None] = mapped_column(PG_UUID(as_uuid=False), nullable=True)
    message_id: Mapped[str | None] = mapped_column(PG_UUID(as_uuid=False), nullable=True)
    trace_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    source: Mapped[str] = mapped_column(String(64), nullable=False, server_default=text("'turn'"))
    calls: Mapped[list] = mapped_column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default=text("'pending'")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
