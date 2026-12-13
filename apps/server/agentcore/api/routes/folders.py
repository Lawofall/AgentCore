"""Folder CRUD routes (项目 = 工作区).

Owner-only: every read/write resolves ``Folder.user_id``; other accounts 404
(IDOR-safe). Soft-deleting a folder archives its conversations in place (keeps
``folder_id``); workspace binding is set at create and is immutable thereafter.

List / create / get-by-id / soft-delete accept either an access session or a
folders narrow ticket (sidecar cloud roster) — the sidecar asks the same
account roster the sidebar does (soft-delete via ``DELETE /{id}``).
Permanent delete / rename / 最近删除 remain access-session only: 彻底删
只由用户确认（删除弹窗勾选，或「最近删除」里再确认），恢复是用户的补救面。
"""

from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.api.dependencies import (
    AuthUser,
    FoldersApiUser,
    get_db,
    get_folder_repo,
)
from agentcore.api.schemas import (
    CreateFolderRequest,
    DeletedFolderListResponse,
    DeletedFolderSummary,
    FolderSummary,
    StatusResponse,
    TrashEmptyResponse,
    UpdateFolderRequest,
)
from agentcore.config import settings
from agentcore.core.errors import (
    ConflictError,
    NotFoundError,
    ValidationError,
)
from agentcore.core.logging import get_logger
from agentcore.db.repositories import FolderRepository
from agentcore.folders.desk import FolderAccess, resolve_folder_access
from agentcore.folders.permanent_delete import (
    permanent_delete_folder,
    purge_trashed_folder,
)
from agentcore.folders.tree_ops import (
    FolderTreeError,
    rename_folder,
    restore_folder_tree,
    soft_delete_folder_tree,
)
from agentcore.fulfill.declare import declare_receipt_root
from agentcore.security.tokens import create_folders_token
from agentcore.workspace.locks import WorkspaceBusyError
from agentcore.workspace.retention import retention_cutoff

logger = get_logger(__name__)

router = APIRouter(prefix="/folders", tags=["folders"])

# Recycle-bin page size. A project list is human-scale; this only bounds a pathological
# account, and「最近删除」has no paging UI to spend a cursor on.
_TRASH_LIST_LIMIT = 200


def _purge_at(folder) -> datetime:
    """When the retention sweeper may hard-purge this soft-deleted project."""
    return folder.deleted_at + timedelta(days=settings.workspace_retention_days)


async def _attach_desk_maps(
    summaries: list[FolderSummary],
    *,
    user_id: str,
    density: Literal["outline", "map"] | None,
) -> list[FolderSummary]:
    """Best-effort orientation. Missing density leaves ``desk_map`` unset (UI lists)."""
    if not density or not summaries:
        return summaries
    from agentcore.api.schemas.conversations import DeskMapView
    from agentcore.workspace.desk_map import desk_map_to_wire, peek_folder_desk_maps

    maps = await peek_folder_desk_maps(
        summaries, owner_user_id=user_id, density=density
    )
    for summary in summaries:
        peeked = maps.get(summary.id)
        if peeked is None:
            continue
        summary.desk_map = DeskMapView.model_validate(desk_map_to_wire(peeked))
    return summaries


async def _require_folder_owner(
    session: AsyncSession, folder_id: str, user_id: str
) -> FolderAccess:
    """Owner-only mutate; anyone else gets 404 (no existence leak)."""
    access = await resolve_folder_access(session, folder_id=folder_id, user_id=user_id)
    if access is None:
        raise NotFoundError("文件夹不存在")
    return access


class FoldersTokenResponse(BaseModel):
    """Freshly minted folders narrow token + lifetime (sidecar roster auth)."""

    token: str
    expires_in_sec: int


@router.post("/token", response_model=FoldersTokenResponse)
async def mint_folders_token(user: AuthUser) -> FoldersTokenResponse:
    """Exchange the caller's cookie/Bearer access session for a folders narrow ticket."""
    return FoldersTokenResponse(
        token=create_folders_token(user.user_id),
        expires_in_sec=settings.folders_token_expire_minutes * 60,
    )


@router.post("", response_model=FolderSummary, status_code=201)
async def create_folder(
    body: CreateFolderRequest,
    user: FoldersApiUser,
    response: Response,
    repo: FolderRepository = Depends(get_folder_repo),
):
    """Create a project, or reuse an existing live local binding (HTTP 200).

    Local mode is unique per ``(user_id, local_root_id, local_subpath)`` — same
    path re-open returns the existing row (VS Code / Cursor workspace reuse).
    Cloud folders land at the tree root; a name already taken among live
    folders gets a numeric suffix rather than a 409 — the name is a path
    segment, and two of them cannot share one directory.

    Registering a local binding also declares that root on the caller's fulfill
    session (``fulfill/declare.py``) — including the reuse branch, where the row
    is old but *this* install may be new to the folder.
    """
    if body.mode == "local":
        assert body.local_root_id is not None  # validated by CreateFolderRequest
        declare_receipt_root(user.user_id, body.local_root_id)
        existing = await repo.find_active_by_local_binding(
            user_id=user.user_id,
            local_root_id=body.local_root_id,
            local_subpath=body.local_subpath,
        )
        if existing is not None:
            response.status_code = 200
            return FolderSummary.from_folder(existing)

    folder = await repo.create(
        user_id=user.user_id,
        name=body.name,
        local_root_id=body.local_root_id if body.mode == "local" else None,
        local_subpath=body.local_subpath if body.mode == "local" else None,
    )
    return FolderSummary.from_folder(folder)


@router.get("", response_model=list[FolderSummary])
async def list_folders(
    user: FoldersApiUser,
    repo: FolderRepository = Depends(get_folder_repo),
    desk_map: Literal["outline", "map"] | None = None,
):
    folders = await repo.list_by_user(user.user_id)
    summaries = [FolderSummary.from_folder(f) for f in folders]
    # Collection is the roster: always outline density even if the caller asked map.
    density = "outline" if desk_map else None
    return await _attach_desk_maps(summaries, user_id=user.user_id, density=density)


# --- 最近删除 (project recycle bin) ---
# Declared ahead of the ``/{folder_id}`` matchers: FastAPI resolves in registration
# order, so a literal ``/trash`` segment must be registered first to win.


@router.get("/trash", response_model=DeletedFolderListResponse)
async def list_deleted_folders(
    user: AuthUser,
    repo: FolderRepository = Depends(get_folder_repo),
):
    """列出可恢复的已删项目（最近删除）。

    Access-session only — the folders narrow ticket is for the sidecar CEO's roster
    chores, and recovery is the user's own remedy surface.
    """
    cutoff = retention_cutoff()
    folders = await repo.list_deleted_by_user(
        user.user_id, not_before=cutoff, limit=_TRASH_LIST_LIMIT
    )
    total = await repo.count_deleted_by_user(user.user_id, not_before=cutoff)
    return DeletedFolderListResponse(
        data=[DeletedFolderSummary.from_folder(f, purge_at=_purge_at(f)) for f in folders],
        total=total,
        retention_days=settings.workspace_retention_days,
    )


@router.post("/trash/{folder_id}/restore", response_model=FolderSummary)
async def restore_deleted_folder(
    folder_id: str,
    user: AuthUser,
    repo: FolderRepository = Depends(get_folder_repo),
    session: AsyncSession = Depends(get_db),
):
    """恢复一个已删项目：项目行复活，名下的对话重新落回这个分组。

    Past retention the answer is 409, never a silent success — the workspace files
    may already be gone. Losing the race with the 6-hour purge sweep between the
    lookup and the conditional UPDATE surfaces the same way (「该项目已被清理」);
    that window is reported honestly rather than reconciled.

    The bare-chat auto cloud desk pointer stays
    cleared — see :meth:`FolderRepository.restore`.
    """
    folder = await repo.get_deleted_by_id(folder_id, user_id=user.user_id)
    if not folder:
        raise NotFoundError("项目不存在或不在最近删除中")
    if folder.deleted_at <= retention_cutoff():
        raise ConflictError(
            f"该项目已超过 {settings.workspace_retention_days} 天保留期，无法恢复"
        )

    try:
        restored = await restore_folder_tree(
            session,
            user_id=user.user_id,
            folder_id=folder_id,
            not_before=retention_cutoff(),
        )
    except WorkspaceBusyError as e:
        raise ConflictError("工作区正忙（有回合在跑），请稍后再恢复") from e
    if restored is None:
        raise ConflictError("该项目已被清理，无法恢复")
    logger.info(
        "folders.restored",
        folder_id=folder_id,
        user_id=user.user_id,
    )
    return FolderSummary.from_folder(restored)


@router.delete("/trash/{folder_id}", response_model=StatusResponse)
async def purge_deleted_folder(
    folder_id: str,
    user: AuthUser,
    repo: FolderRepository = Depends(get_folder_repo),
):
    """从「最近删除」彻底删除一个项目：对话 + 云端文件 + 这张桌的设定。

    Disk is the tombstone path — never the live ``rel_path`` (that slot was
    released at soft-delete and may already host a new folder). Restore that
    wins the race is 409; a busy workspace is the same 409 restore already uses.
    """
    folder = await repo.get_deleted_by_id(folder_id, user_id=user.user_id)
    if not folder:
        raise NotFoundError("项目不存在或不在最近删除中")
    if folder.deleted_at <= retention_cutoff():
        raise ConflictError(
            f"该项目已超过 {settings.workspace_retention_days} 天保留期，无法彻底删除"
        )

    try:
        wiped = await purge_trashed_folder(folder_id=folder_id, user_id=user.user_id)
    except WorkspaceBusyError as e:
        raise ConflictError("工作区正忙（有回合在跑），请稍后再彻底删除") from e
    if not wiped:
        raise ConflictError("该项目已被清理，无法彻底删除")
    logger.info(
        "folders.trash_purged",
        folder_id=folder_id,
        user_id=user.user_id,
    )
    return StatusResponse()


@router.delete("/trash", response_model=TrashEmptyResponse)
async def empty_deleted_folders(
    user: AuthUser,
    repo: FolderRepository = Depends(get_folder_repo),
):
    """彻底删除「最近删除」里仍在保留期内的全部项目。

    Each row uses the tombstone purge (chats + cloud files + desk settings; never
    the user's OS directory). A workspace a turn still holds stays in the bin and
    is counted in ``skipped_busy``; the rest continue. A restore that already won
    is skipped, not a failure of the whole empty.
    """
    cutoff = retention_cutoff()
    folder_ids = await repo.list_deleted_ids_by_user(user.user_id, not_before=cutoff)
    purged = 0
    skipped_busy = 0
    for folder_id in folder_ids:
        try:
            wiped = await purge_trashed_folder(folder_id=folder_id, user_id=user.user_id)
        except WorkspaceBusyError:
            skipped_busy += 1
            continue
        if not wiped:
            continue
        logger.info(
            "folders.trash_purged",
            folder_id=folder_id,
            user_id=user.user_id,
        )
        purged += 1
    return TrashEmptyResponse(purged=purged, skipped_busy=skipped_busy)


@router.get("/{folder_id}", response_model=FolderSummary)
async def get_folder(
    folder_id: str,
    user: FoldersApiUser,
    session: AsyncSession = Depends(get_db),
    desk_map: Literal["outline", "map"] | None = None,
):
    """Owner fetch. Other accounts 404."""
    access = await _require_folder_owner(session, folder_id, user.user_id)
    summaries = await _attach_desk_maps(
        [FolderSummary.from_folder(access.folder)],
        user_id=user.user_id,
        density=desk_map,
    )
    return summaries[0]


@router.patch("/{folder_id}", response_model=FolderSummary)
async def update_folder(
    folder_id: str,
    body: UpdateFolderRequest,
    user: AuthUser,
    repo: FolderRepository = Depends(get_folder_repo),
    session: AsyncSession = Depends(get_db),
):
    """Rename a folder — DB row and the directory move together.

    Refuses with 409 while a turn holds the workspace lock: moving the directory
    out from under a running turn is not something to do silently, and neither is
    queueing the user's rename behind it (不得静默改名).
    """
    fields = body.model_fields_set
    await _require_folder_owner(session, folder_id, user.user_id)
    folder = None
    try:
        if "name" in fields and body.name is not None:
            folder = await rename_folder(
                session, user_id=user.user_id, folder_id=folder_id, new_name=body.name
            )
            if folder is None:
                raise NotFoundError("文件夹不存在")
    except FolderTreeError as e:
        raise ValidationError(str(e)) from e
    except WorkspaceBusyError as e:
        raise ConflictError("工作区正忙（有回合在跑），请稍后再改名") from e

    if folder is None:
        folder = await repo.get_by_id(folder_id, user_id=user.user_id)
    if not folder:
        raise NotFoundError("文件夹不存在")
    return FolderSummary.from_folder(folder)


@router.delete("/{folder_id}", response_model=StatusResponse)
async def delete_folder(
    folder_id: str,
    user: FoldersApiUser,
    session: AsyncSession = Depends(get_db),
):
    """软删项目（项目进回收站，名下对话原样留着；工作区走保留期自动清理）。

    The directory is parked in the tombstone area so the name is free again
    immediately (双模式工作区 §5.4).

    Reachable with a folders narrow ticket so sidecar and the sidebar share
    the same soft-delete path. The irreversible twin below stays
    access-session only.
    """
    try:
        await _require_folder_owner(session, folder_id, user.user_id)
        repo = FolderRepository(session)
        subtree_ids = await repo.list_live_subtree_ids(
            folder_id, user_id=user.user_id
        )
        deleted = await soft_delete_folder_tree(
            session, user_id=user.user_id, folder_id=folder_id
        )
    except WorkspaceBusyError as e:
        raise ConflictError("工作区正忙（有回合在跑），请稍后再删除") from e
    if not deleted:
        raise NotFoundError("文件夹不存在")
    from agentcore.memory.account_prepare_cache import hibernate_folder_injection_cache

    await hibernate_folder_injection_cache(user.user_id, subtree_ids)
    return StatusResponse()


@router.delete("/{folder_id}/permanent", response_model=StatusResponse)
async def delete_folder_permanent(
    folder_id: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_db),
):
    """彻底删除文件夹：清盘对话 + 云端工作区/快照，再移除文件夹行.

    Distinct from ``DELETE /{folder_id}`` (soft-delete + archive).
    Local-mode OS directories are never touched — only DB + server-side data.
    """
    await _require_folder_owner(session, folder_id, user.user_id)
    deleted = await permanent_delete_folder(folder_id=folder_id, user_id=user.user_id)
    if not deleted:
        raise NotFoundError("文件夹不存在")
    return StatusResponse()
