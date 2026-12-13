"""Folder access: ``Folder.user_id`` is the owner and the only reader.

``resolve_folder_access`` is the single gate; outsiders get ``None`` → routes 404
(no existence leak).
"""

from __future__ import annotations

from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.core.logging import get_logger
from agentcore.db.models import Conversation, Folder
from agentcore.db.repositories.folders import FolderRepository

logger = get_logger(__name__)


@dataclass(frozen=True)
class FolderAccess:
    """A live project owned by the caller."""

    folder: Folder

    @property
    def owner_user_id(self) -> str:
        return self.folder.user_id


@dataclass(frozen=True)
class ConversationAccess:
    conversation: Conversation

    @property
    def workspace_user_id(self) -> str:
        return self.conversation.user_id


async def resolve_folder_access(
    session: AsyncSession, *, folder_id: str, user_id: str
) -> FolderAccess | None:
    """Owner access to a live project; ``None`` → 404."""
    folder = await FolderRepository(session).get_by_id_unscoped(folder_id)
    if folder is None or folder.user_id != user_id:
        return None
    return FolderAccess(folder=folder)


async def resolve_conversation_access(
    session: AsyncSession, *, conversation_id: str, user_id: str
) -> ConversationAccess | None:
    """Bare chat: owner only. Project chat: the project's owner only."""
    from agentcore.core.types import is_uuid_id
    from agentcore.db.repositories.conversations import ConversationRepository

    if not is_uuid_id(conversation_id):
        return None
    conv = await ConversationRepository(session).get_by_id_unscoped(conversation_id)
    if conv is None:
        return None
    if conv.folder_id:
        access = await resolve_folder_access(
            session, folder_id=conv.folder_id, user_id=user_id
        )
        if access is None:
            return None
        return ConversationAccess(conversation=conv)
    if conv.user_id != user_id:
        return None
    return ConversationAccess(conversation=conv)


async def resolve_folder_owner_user_id(
    folder_id: str | None, *, session: AsyncSession | None = None
) -> str | None:
    """Folder.user_id for disk / lock / folder-layer injection. None if missing.

    Sidecar (folders 窄票 bound, no session) asks cloud ``GET /v1/folders/{id}`` —
    desktop has no local Postgres. Cloud API / explicit ``session`` keep the
    in-process row. Connectivity failure degrades to None (same posture as
    explore-gate), never ``PIPELINE_ERROR``.
    """
    from agentcore.core.types import is_uuid_id

    if not folder_id or not is_uuid_id(folder_id):
        return None
    if session is None:
        from agentcore.folders.credentials import (
            FoldersCloudError,
            cloud_get_folder,
            get_folders_credentials,
        )

        creds = get_folders_credentials()
        if creds is not None:
            try:
                summary = await cloud_get_folder(creds, folder_id=folder_id)
            except FoldersCloudError as e:
                logger.warning(
                    "folders.owner_cloud_failed",
                    folder_id=folder_id,
                    error=str(e),
                    code=e.code,
                )
                return None
            if summary is None:
                return None
            owner = summary.get("owner_user_id")
            return str(owner) if isinstance(owner, str) and owner.strip() else None
        from agentcore.db.sidecar_tickets import sidecar_narrow_tickets_bound

        if sidecar_narrow_tickets_bound():
            return None
    return await _folder_owner_from_db(folder_id, session=session)


async def _folder_owner_from_db(
    folder_id: str, *, session: AsyncSession | None
) -> str | None:
    from agentcore.db.base import async_session_factory
    from agentcore.db.errors import DatabaseUnavailableError, is_db_connectivity_error

    try:
        if session is not None:
            folder = await FolderRepository(session).get_by_id_unscoped(folder_id)
            return folder.user_id if folder is not None else None
        async with async_session_factory() as owned:
            folder = await FolderRepository(owned).get_by_id_unscoped(folder_id)
            return folder.user_id if folder is not None else None
    except Exception as e:  # noqa: BLE001 — connectivity vs programming split below
        if isinstance(e, DatabaseUnavailableError) or is_db_connectivity_error(e):
            logger.warning(
                "folders.owner_db_unavailable",
                folder_id=folder_id,
                error=str(e),
            )
            return None
        raise
