"""SQL fragments: agent/folder visibility for a single owner."""

from __future__ import annotations

from sqlalchemy import and_, or_, select
from sqlalchemy.sql.elements import ColumnElement

from agentcore.db.models import Agent, Folder


def owned_folder_ids(user_id: str):
    """Owner's folders including soft-deleted."""
    return select(Folder.id).where(Folder.user_id == user_id)


def live_folder_ids(user_id: str):
    """Owner's folders whose project has not been soft-deleted."""
    return select(Folder.id).where(
        Folder.user_id == user_id, Folder.deleted_at.is_(None)
    )


def agent_visible_clause(user_id: str) -> ColumnElement[bool]:
    """Own bare agents + own projects (incl. trashed)."""
    return or_(
        and_(Agent.folder_id.is_(None), Agent.user_id == user_id),
        Agent.folder_id.in_(owned_folder_ids(user_id)),
    )


def agent_in_live_container_clause(user_id: str) -> ColumnElement[bool]:
    """Bare agents + agents whose project is still live — the listable set."""
    return or_(
        and_(Agent.folder_id.is_(None), Agent.user_id == user_id),
        Agent.folder_id.in_(live_folder_ids(user_id)),
    )


def agent_deleted_visible_clause(user_id: str) -> ColumnElement[bool]:
    """Soft-deleted agents the caller may see in trash."""
    return or_(
        and_(Agent.folder_id.is_(None), Agent.user_id == user_id),
        Agent.folder_id.in_(owned_folder_ids(user_id)),
    )


def folder_accessible_clause(user_id: str) -> ColumnElement[bool]:
    """Live project is owned by caller."""
    return Folder.user_id == user_id
