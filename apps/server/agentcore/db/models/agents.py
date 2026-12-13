"""Agent domain models: Agent, Folder, Message, MemoryUpdateRow, AgentExternalGrant."""

from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from agentcore.db.base import Base

from ._helpers import _new_uuid

AGENT_STATUSES = ("active", "archived", "merged")


# --- Agents ---


class Agent(Base):
    __tablename__ = "agents"
    __table_args__ = (
        CheckConstraint(
            "status in ('active', 'archived', 'merged')",
            name="ck_agents_status",
        ),
        Index(
            "uq_agents_user_master",
            "user_id",
            unique=True,
            postgresql_where=text("is_master IS TRUE AND deleted_at IS NULL"),
        ),
        Index(
            "uq_agents_user_client_request",
            "user_id",
            "client_request_id",
            unique=True,
            postgresql_where=text("client_request_id IS NOT NULL"),
        ),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), index=True)
    name: Mapped[str] = mapped_column(String(500), nullable=False, server_default=text("''"))
    is_master: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    purpose: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default=text("''"))
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default=text("''"))
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="active", server_default=text("'active'")
    )
    merged_into_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), index=True, nullable=True
    )
    merged_context: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_agent_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), index=True, nullable=True
    )
    pinned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    summary_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    mode: Mapped[str] = mapped_column(String(20), default="chat", server_default=text("'chat'"))
    # Agent workspace boundary: {"boundary": "read"|"folder"|"computer"|"full"}.
    permission_axes: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=lambda: {"boundary": "computer"},
        server_default=text("'{\"boundary\":\"computer\"}'::jsonb"),
    )
    assembly_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), nullable=True
    )
    model_override: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    folder_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False),
        ForeignKey(
            "folders.id", name="fk_agents_folder_id", ondelete="RESTRICT"
        ),
        index=True,
        nullable=True,
    )
    auto_desk_folder_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False),
        ForeignKey(
            "folders.id",
            name="fk_agents_auto_desk_folder_id",
            ondelete="SET NULL",
        ),
        index=True,
        nullable=True,
    )
    local_container_root_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
    local_root_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
    local_subpath: Mapped[str | None] = mapped_column(String(400), nullable=True)
    compaction_summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    compacted_through: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    compaction_input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    context_cut_undo: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    client_request_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    # Activity timestamp — only restamped by turn activity (touch_activity).
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


# --- Folders ---


class Folder(Base):
    __tablename__ = "folders"
    __table_args__ = (
        Index(
            "uq_folders_user_rel_path_live",
            "user_id",
            text("lower(rel_path)"),
            unique=True,
            postgresql_where=text("deleted_at IS NULL AND rel_path IS NOT NULL"),
        ),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    user_id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    rel_path: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    local_root_id: Mapped[str | None] = mapped_column(String(200), nullable=True)
    local_subpath: Mapped[str | None] = mapped_column(String(400), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()"), onupdate=datetime.now
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    delete_origin: Mapped[str | None] = mapped_column(String(20), nullable=True)


# --- Messages ---

UQ_MESSAGES_EXECUTION_HARVEST = "uq_messages_execution_harvest"
_HARVEST_USER_EXECUTION_WHERE = (
    "role = 'user' "
    "AND usage ->> 'origin' = 'execution_harvest' "
    "AND COALESCE(usage ->> 'execution_id', '') <> '' "
    "AND created_at >= TIMESTAMPTZ '2026-08-18 06:00:00+00'"
)


def is_execution_harvest_conflict(exc: BaseException) -> bool:
    """True when ``exc`` is the harvest-user unique index losing the race."""
    orig = getattr(exc, "orig", None)
    diag = getattr(orig, "diag", None)
    name = getattr(diag, "constraint_name", None)
    if name == UQ_MESSAGES_EXECUTION_HARVEST:
        return True
    return UQ_MESSAGES_EXECUTION_HARVEST in f"{exc} {orig or ''}"


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        Index("ix_messages_agent_created", "agent_id", "created_at"),
        Index(
            UQ_MESSAGES_EXECUTION_HARVEST,
            text("(usage ->> 'execution_id')"),
            unique=True,
            postgresql_where=text(_HARVEST_USER_EXECUTION_WHERE),
        ),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    agent_id: Mapped[str] = mapped_column(
        PG_UUID(as_uuid=False),
        ForeignKey(
            "agents.id",
            name="fk_messages_agent_id",
            ondelete="CASCADE",
        ),
    )
    role: Mapped[str] = mapped_column(String(20))
    content: Mapped[str | None] = mapped_column(Text, nullable=True)
    reasoning_content: Mapped[str | None] = mapped_column(Text, nullable=True)
    usage: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    attachments: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    agent_mentions: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    citations: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    evidence_ledger: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    cost: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    trace_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    baseline_snapshot_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


# --- Memory updates ---


class MemoryUpdateRow(Base):
    """One memory write notice anchored to an agent."""

    __tablename__ = "memory_updates"
    __table_args__ = (
        Index("ix_memory_updates_agent", "agent_id", "created_at"),
        Index("ix_memory_updates_user", "user_id", "created_at"),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    agent_id: Mapped[str] = mapped_column(
        PG_UUID(as_uuid=False),
        ForeignKey(
            "agents.id",
            name="fk_memory_updates_agent_id",
            ondelete="CASCADE",
        ),
    )
    user_id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False))
    kind: Mapped[str] = mapped_column(String(32), nullable=False, server_default=text("'semantic'"))
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    items: Mapped[list] = mapped_column(
        JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb")
    )
    anchor_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )


# --- External directory grants ---


class AgentExternalGrant(Base):
    """One agent-scoped directory grant (working root or extra folder)."""

    __tablename__ = "agent_external_grants"
    __table_args__ = (
        UniqueConstraint(
            "agent_id",
            "alias",
            name="uq_agent_external_grants_agent_alias",
        ),
        UniqueConstraint(
            "agent_id",
            "root_id",
            name="uq_agent_external_grants_agent_root",
        ),
        Index("ix_agent_external_grants_agent", "agent_id"),
        Index(
            "uq_agent_external_grants_one_working_root",
            "agent_id",
            unique=True,
            postgresql_where=text("working_root IS TRUE"),
        ),
    )

    id: Mapped[str] = mapped_column(PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid)
    agent_id: Mapped[str] = mapped_column(
        PG_UUID(as_uuid=False),
        ForeignKey(
            "agents.id",
            name="fk_agent_external_grants_agent_id",
            ondelete="CASCADE",
        ),
    )
    alias: Mapped[str] = mapped_column(String(64), nullable=False)
    root_id: Mapped[str] = mapped_column(String(64), nullable=False)
    device_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    label: Mapped[str] = mapped_column(String(500), nullable=False, server_default=text("''"))
    mode: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default=text("'readonly'")
    )
    working_root: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
