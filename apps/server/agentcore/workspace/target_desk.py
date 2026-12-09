"""Target folder binding and persisted bare-chat auto-desk adoption.

Extracted from the retired delegate target-desktop layer: single-agent sessions
still use ``adopt_persisted_auto_desk`` (for bare-chat cloud landing desks) and
``load_target_folder_binding`` / ``build_target_backend`` (for read-only named
desk reads in ``tools.builtin.file_ops.named_desk_read``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from agentcore.core.logging import get_logger
from agentcore.workspace.locate import (
    LocalBinding,
    build_workspace,
    resolve_conversation_local_binding,
)
from agentcore.workspace.protocol import WorkspaceBackend

logger = get_logger(__name__)


class TargetDesktopError(RuntimeError):
    """User-facing error raised when a target folder cannot be bound."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class TargetFolderBinding:
    """Resolved Folder row bits needed to build a target workspace desk."""

    folder_id: str
    name: str
    local_binding: LocalBinding | None
    rel_path: str | None = None


@dataclass(frozen=True)
class AdoptedAutoDesk:
    """Birth scratch swapped onto a persisted bare-chat landing Folder."""

    backend: Any
    folder_id: str


@dataclass(frozen=True)
class _LandingBackendAttempt:
    backend: Any | None
    folder_id: str | None = None
    moved: int = 0
    missing: bool = False


async def load_target_folder_binding(
    *,
    folder_id: str,
    user_id: str,
) -> TargetFolderBinding | None:
    """Owner-scoped Folder lookup -> binding for ``build_workspace``."""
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
                "workspace.target_folder_cloud_failed",
                folder_id=folder_id,
                user_id=user_id,
                error=str(e),
                code=e.code,
            )
            raise TargetDesktopError(f"无法绑定目标文件夹。{e.message}") from e
        if summary is None:
            return None
        binding = resolve_conversation_local_binding(
            local_root_id=summary.get("local_root_id"),
            local_subpath=summary.get("local_subpath"),
            label=str(summary.get("name") or "workspace"),
        )
        rel_path = summary.get("rel_path")
        return TargetFolderBinding(
            folder_id=str(summary.get("id") or folder_id),
            name=str(summary.get("name") or ""),
            local_binding=binding,
            rel_path=rel_path if isinstance(rel_path, str) and rel_path else None,
        )

    from agentcore.db.base import async_session_factory
    from agentcore.db.errors import DATABASE_UNAVAILABLE_MESSAGE, is_db_connectivity_error
    from agentcore.db.repositories import FolderRepository

    try:
        async with async_session_factory() as session:
            folder = await FolderRepository(session).get_by_id(folder_id, user_id=user_id)
            if folder is None:
                return None
            binding = resolve_conversation_local_binding(
                local_root_id=folder.local_root_id,
                local_subpath=folder.local_subpath,
                label=folder.name or "workspace",
            )
            return TargetFolderBinding(
                folder_id=folder.id,
                name=folder.name or "",
                local_binding=binding,
                rel_path=folder.rel_path,
            )
    except Exception as e:  # noqa: BLE001 — classify connectivity vs bubble
        if is_db_connectivity_error(e):
            logger.warning(
                "workspace.target_folder_db_unreachable",
                folder_id=folder_id,
                user_id=user_id,
                error=str(e),
            )
            raise TargetDesktopError(
                f"无法绑定目标文件夹。{DATABASE_UNAVAILABLE_MESSAGE}"
            ) from e
        raise


def build_target_backend(
    *,
    user_id: str,
    folder_id: str,
    conversation_id: str,
    sink: Any,
    local_binding: LocalBinding | None,
    folder_rel_path: str | None = None,
) -> WorkspaceBackend:
    """Build a workspace desk for ``folder_id`` without touching session binding."""
    return build_workspace(
        user_id=user_id,
        folder_id=folder_id,
        folder_rel_path=folder_rel_path,
        conversation_id=conversation_id,
        sink=sink,
        local_binding=local_binding,
    )


async def _load_auto_desk_folder_id(
    *,
    user_id: str,
    conversation_id: str | None,
) -> str | None:
    if not conversation_id or not user_id:
        return None
    try:
        from agentcore.db.base import async_session_factory
        from agentcore.db.repositories import ConversationRepository

        async with async_session_factory() as session:
            conv = await ConversationRepository(session).get_by_id(conversation_id, user_id=user_id)
        if conv is None:
            return None
        raw = getattr(conv, "auto_desk_folder_id", None)
        if isinstance(raw, str) and raw.strip():
            return raw.strip()
    except Exception:  # noqa: BLE001
        logger.debug(
            "workspace.auto_desk_folder_id_lookup_failed",
            conversation_id=conversation_id,
            exc_info=True,
        )
    return None


async def _clear_stale_auto_desk_folder_id(
    *,
    user_id: str,
    conversation_id: str | None,
    folder_id: str,
) -> bool:
    cleaned = folder_id.strip() if isinstance(folder_id, str) else ""
    if not conversation_id or not user_id or not cleaned:
        return False
    try:
        from agentcore.db.base import async_session_factory
        from agentcore.db.repositories import ConversationRepository

        async with async_session_factory() as session:
            return await ConversationRepository(session).clear_auto_desk_folder_id(
                conversation_id,
                user_id=user_id,
                expected_folder_id=cleaned,
            )
    except Exception:  # noqa: BLE001
        logger.warning(
            "workspace.auto_desk_pointer_clear_failed",
            conversation_id=conversation_id,
            folder_id=cleaned,
            exc_info=True,
        )
        return False


async def _try_landing_backend(
    *,
    folder_id: str,
    user_id: str,
    conversation_id: str | None,
    old_backend: Any,
    sink: Any,
) -> _LandingBackendAttempt:
    cleaned = folder_id.strip() if isinstance(folder_id, str) else ""
    if not cleaned:
        return _LandingBackendAttempt(backend=None)
    try:
        binding = await load_target_folder_binding(folder_id=cleaned, user_id=user_id)
    except TargetDesktopError as e:
        logger.warning("workspace.auto_desk_bind_failed", folder_id=cleaned, error=e.message)
        return _LandingBackendAttempt(backend=None)
    except Exception as e:  # noqa: BLE001
        logger.warning("workspace.auto_desk_bind_failed", folder_id=cleaned, error=str(e))
        return _LandingBackendAttempt(backend=None)
    if binding is None:
        await _clear_stale_auto_desk_folder_id(
            user_id=user_id,
            conversation_id=conversation_id,
            folder_id=cleaned,
        )
        return _LandingBackendAttempt(backend=None, missing=True)
    if not conversation_id:
        return _LandingBackendAttempt(backend=None)

    backend = build_target_backend(
        user_id=user_id,
        folder_id=binding.folder_id,
        folder_rel_path=binding.rel_path,
        conversation_id=conversation_id,
        sink=sink,
        local_binding=binding.local_binding,
    )
    from agentcore.workspace.migrate_tree import migrate_and_transfer_cloud_backend

    moved = migrate_and_transfer_cloud_backend(old_backend, backend)
    return _LandingBackendAttempt(backend=backend, folder_id=binding.folder_id, moved=moved)


async def adopt_persisted_auto_desk(
    *,
    birth_folder_id: str | None,
    user_id: str,
    conversation_id: str | None,
    birth_backend: Any,
    sink: Any,
) -> AdoptedAutoDesk | None:
    """Swap onto the persisted bare-chat landing Folder. Does not provision."""
    if birth_folder_id:
        return None
    if getattr(birth_backend, "location", None) == "local":
        return None
    if not user_id or not conversation_id:
        return None
    persisted = await _load_auto_desk_folder_id(
        user_id=user_id, conversation_id=conversation_id
    )
    if not persisted:
        return None
    attempt = await _try_landing_backend(
        folder_id=persisted,
        user_id=user_id,
        conversation_id=conversation_id,
        old_backend=birth_backend,
        sink=sink,
    )
    if attempt.backend is None:
        return None
    return AdoptedAutoDesk(backend=attempt.backend, folder_id=attempt.folder_id or persisted)
