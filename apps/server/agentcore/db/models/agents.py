"""Agent domain models: minimal 2-table core (``agents`` + ``agent_messages``).

File-native living profile (``AGENT.md``) and on-demand memories (``memory/*.md``)
live on local disk under ``~/.agentcore/users/<user_id>/agents/`` — not in DB columns.
"""

from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from agentcore.db.base import Base

from ._helpers import _new_uuid

AGENT_MESSAGE_ROLES = ("user", "assistant")
AGENT_MESSAGE_STATUSES = ("running", "waiting_user", "completed", "interrupted", "error")


class Agent(Base):
    """One autonomous Agent context entity (either the user's unique Master Agent or a flat Agent)."""

    __tablename__ = "agents"
    __table_args__ = (
        Index(
            "uq_agents_user_master",
            "user_id",
            unique=True,
            postgresql_where=text("is_master IS TRUE AND deleted_at IS NULL"),
        ),
        Index("ix_agents_user_active", "user_id", "pinned", "updated_at"),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False, server_default=text("''"))
    is_master: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    pinned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    has_unread: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AgentMessage(Base):
    """One user or assistant message in an Agent's timeline (also persists in-flight turns)."""

    __tablename__ = "agent_messages"
    __table_args__ = (
        CheckConstraint(
            "role in ('user', 'assistant')",
            name="ck_agent_messages_role",
        ),
        CheckConstraint(
            "status in ('running', 'waiting_user', 'completed', 'interrupted', 'error')",
            name="ck_agent_messages_status",
        ),
        Index("ix_agent_messages_agent_created", "agent_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    agent_id: Mapped[str] = mapped_column(
        PG_UUID(as_uuid=False),
        ForeignKey(
            "agents.id",
            name="fk_agent_messages_agent_id",
            ondelete="CASCADE",
        ),
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    # Open string trigger origin: 'user' | 'master' (extensible to 'schedule' | 'event').
    source: Mapped[str] = mapped_column(
        String(32), nullable=False, default="user", server_default=text("'user'")
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="completed", server_default=text("'completed'")
    )
    content: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default=text("''"))
    # Local attachment metadata: [{path, name, mime}].
    attachments: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    reasoning: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Per-turn tool steps: [{id, name, args, result, ok, duration_ms}].
    tool_steps: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    # Pending ask_user / high-risk approval payload when status == 'waiting_user'.
    pending_interaction: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    usage: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
