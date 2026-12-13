"""Conversation CRUD: create / grouped / get / update / delete / restore.

Every route requires an authenticated user and is scoped to that user's own
conversations: reads/writes pass ``user_id`` into the repository so a non-owner
receives 404 (never another user's data — IDOR-safe).

Project membership is birth-time only (``folder_id`` on create); there is no
PATCH …/folder — sessions keep their birth project for life.

列表已拆（对话列表 → Agent 改造第一批）：``GET ""`` / ``GET /trash`` / 彻底删除 /
``GET /{id}/export`` 随列表一起下线；``GET /grouped`` 仍在，作为「当前这场」的
元数据源，直到元数据改按 id 单取。
"""

from fastapi import APIRouter, Depends

from agentcore.api.dependencies import (
    AuthUser,
    get_conversation_repo,
    get_folder_repo,
    get_message_repo,
)
from agentcore.api.schemas import (
    AutoTitleRequest,
    AutoTitleResponse,
    ConversationSummary,
    CreateConversationRequest,
    DuplicateConversationRequest,
    FolderGroup,
    GroupedConversationsResponse,
    PermissionAxesUpdate,
    StatusResponse,
    UpdateConversationRequest,
    conversation_summary_from_orm,
)
from agentcore.config import settings
from agentcore.conversation.common import (
    default_permission_axes_for_user,
    fallback_title,
    mint_title_if_empty,
)
from agentcore.conversation.context_gap import visible_window_messages
from agentcore.conversation.fork_title import next_fork_title
from agentcore.conversation.store import MESSAGE_STATUS_RUNNING
from agentcore.core.errors import ConflictError, NotFoundError
from agentcore.core.logging import get_logger
from agentcore.db.models import Conversation
from agentcore.db.repositories import (
    ConversationRepository,
    FolderRepository,
    MessageRepository,
)
from agentcore.workspace.retention import retention_cutoff

from ._helpers import _require_conversation_write

logger = get_logger(__name__)

router = APIRouter(prefix="/conversations", tags=["conversations"])


def _summary_with_count(
    conv: Conversation,
    counts: dict[str, int],
    unfolded: dict[str, int] | None = None,
    previews: dict[str, str] | None = None,
    first_user_messages: dict[str, str] | None = None,
) -> ConversationSummary:
    """Build a conversation summary, filling ``message_count`` from a counts map.

    The grouped endpoint precomputes counts in one query (see
    ``MessageRepository.counts_for_conversations``) and passes the map here so the
    shell gets each chat's count without an N+1; absent ids default to 0.

    ``previews`` is the same batch overlay for ``last_message_preview`` (last
    visible assistant sentence; absent → null, never a user turn).

    ``first_user_messages`` is the same batch overlay for an empty DB ``title``
    (display-only ``fallback_title``; absent → leave empty). Never writes the column.

    ``unfolded`` is the same trick for the un-folded backlog (:func:`_unfolded_counts`),
    and only its keys get a ``context_gap`` verdict — a conversation left out was never
    a candidate, which is not the same as one proven intact.
    """
    preview = None if previews is None else previews.get(conv.id)
    first_user = None if first_user_messages is None else first_user_messages.get(conv.id)
    kwargs: dict = {
        "message_count": counts.get(conv.id, 0),
        "last_message_preview": preview,
        "first_user_message": first_user,
    }
    if unfolded is not None and conv.id in unfolded:
        kwargs["unfolded_messages"] = unfolded[conv.id]
    return conversation_summary_from_orm(conv, **kwargs)


def _orm_summary(conv: Conversation, **kwargs) -> ConversationSummary:
    return conversation_summary_from_orm(conv, **kwargs)


async def _first_user_contents_for_untitled(
    msg_repo: MessageRepository, conversations: list[Conversation]
) -> dict[str, str]:
    """Batch first user bodies for conversations whose DB ``title`` is still empty."""
    untitled = [c.id for c in conversations if not (c.title and str(c.title).strip())]
    if not untitled:
        return {}
    return await msg_repo.first_user_contents_for_conversations(untitled)


async def _unfolded_counts(msg_repo: MessageRepository, counts: dict[str, int]) -> dict[str, int]:
    """Un-folded backlog per conversation, for the few chats it could matter for.

    A chat cannot be hiding history it never had: un-folded ≤ total, so anything at
    or under the smallest window the loader ever falls back to is intact by
    arithmetic alone. Screening on the counts we already have keeps the second query
    off the overwhelmingly common sidebar — every chat short — and narrows it to the
    handful of long ones when it does run.
    """
    floor = visible_window_messages(has_summary=False)
    candidates = [cid for cid, n in counts.items() if n > floor]
    if not candidates:
        return {}
    unfolded = await msg_repo.unfolded_counts_for_conversations(candidates)
    # Absent = every message already folded; say 0 rather than「没算过」.
    return {cid: unfolded.get(cid, 0) for cid in candidates}


@router.post("", response_model=ConversationSummary, status_code=201)
async def create_conversation(
    body: CreateConversationRequest,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
    folder_repo: FolderRepository = Depends(get_folder_repo),
):
    """Create a conversation; optionally idempotent on ``client_request_id``.

    One send used to be able to create two identical chats (a double-tap, or two
    sockets firing 14ms apart), each of which then ran a full turn and billed for
    it. A client that mints a ``client_request_id`` per send gets exactly one
    conversation back for that key — the repeat returns the first one, same 201,
    same body. Omitting the key keeps the old behaviour verbatim: no heuristic
    (same title / same user / N seconds) ever stands in for an explicit key.
    """
    client_request_id = (body.client_request_id or "").strip() or None
    conv = None
    created = True

    if client_request_id is not None:
        # Answer the repeat here, before the folder check and the profile
        # snapshot: it already has its conversation, and re-running those only
        # risks failing it for a reason the first request never hit (a profile
        # deleted in between) while spending queries on a result we discard.
        conv = await repo.get_by_client_request_id(
            user_id=user.user_id, client_request_id=client_request_id
        )
        created = conv is None

    if conv is None:
        # A non-null target folder must be one of the user's own live folders (else
        # 404), mirroring the move endpoint so a chat can never be born in someone
        # else's or a deleted folder.
        if body.folder_id is not None:
            folder = await folder_repo.get_accessible(body.folder_id, user_id=user.user_id)
            if not folder:
                raise NotFoundError("文件夹不存在")
        # Session permission axes: explicit body wins; else last-picked (computer if none).
        if body.permission_axes is not None:
            axes = body.permission_axes.to_axes().to_dict()
        else:
            axes = (await default_permission_axes_for_user(repo._session, user.user_id)).to_dict()
        # 新建拍快照：显式装配钉住；省略则写入当时星标。
        from agentcore.llm.model_profiles import LlmModelProfileService

        profile_svc = LlmModelProfileService(repo._session)
        if "assembly_id" in body.model_fields_set and body.assembly_id is not None:
            pin = await profile_svc.ensure_profile_usable(user.user_id, body.assembly_id)
        else:
            pin = await profile_svc.snapshot_default_profile_id(user.user_id)
        override_payload = None
        if "model_override" in body.model_fields_set and body.model_override is not None:
            override_payload = await profile_svc.normalize_conversation_override(
                user.user_id, body.model_override
            )
            from agentcore.db.repositories import UserRepository
            from agentcore.llm.model_visibility import byok_refs_from_override

            await UserRepository(repo._session).enable_picker_refs(
                user.user_id, byok_refs_from_override(override_payload)
            )
        # Project chats inherit the project's workspace — never write session-level
        # local_* / container columns. 裸聊 keeps desktop local-first intent.
        container_root = body.local_container_root_id if body.folder_id is None else None
        if client_request_id is None:
            conv = await repo.create(
                user_id=user.user_id,
                title=body.title,
                folder_id=body.folder_id,
                local_container_root_id=container_root,
                permission_axes=axes,
                assembly_id=pin,
                model_override=override_payload,
            )
        else:
            conv, created = await repo.create_idempotent(
                user_id=user.user_id,
                client_request_id=client_request_id,
                title=body.title,
                folder_id=body.folder_id,
                local_container_root_id=container_root,
                permission_axes=axes,
                assembly_id=pin,
                model_override=override_payload,
            )

    # The create itself was invisible in production: the 8 duplicate-conversation
    # reports over 7 days could only be reconstructed from what the chats later
    # did. One line per accepted POST makes「一次发送建出两条」countable, and
    # ``idempotent_hit`` measures how often the key is actually saving a run.
    logger.info(
        "conversation.created",
        user_id=user.user_id,
        conversation_id=conv.id,
        folder_id=conv.folder_id,
        client_request_id=client_request_id,
        idempotent_hit=not created,
    )
    return conversation_summary_from_orm(conv)


@router.post("/{conversation_id}/duplicate", response_model=ConversationSummary, status_code=201)
async def duplicate_conversation(
    conversation_id: str,
    body: DuplicateConversationRequest,
    user: AuthUser,
    conv_repo: ConversationRepository = Depends(get_conversation_repo),
    msg_repo: MessageRepository = Depends(get_message_repo),
):
    """Clone the transcript through one message into a new conversation (克隆对话).

    Owner-scoped (404 for a non-owner / missing source / cutoff not in this chat).
    ``until_message_id`` is required: the copy includes that row and every earlier
    row; later turns stay on the source. The original is unchanged. Inherits folder
    (same workspace) and local-first intent. Title is ``{stem} (n)`` with n from 1
    among the caller's live chats (empty source uses the sidebar fallback, then
    「新对话」). Content-level fields only — ``MessageRepository.copy_through``
    does not copy the team-graph journal. A still-generating cutoff is 409.
    Returns the new conversation summary.
    """
    src = await conv_repo.get_by_id(conversation_id, user_id=user.user_id)
    if not src:
        raise NotFoundError("对话不存在")
    await _require_conversation_write(conversation_id, user.user_id, conv_repo._session)
    until = await msg_repo.get_by_id(body.until_message_id, conversation_id=conversation_id)
    if until is None:
        raise NotFoundError("消息不存在")
    usage = until.usage if isinstance(until.usage, dict) else {}
    if usage.get("status") == MESSAGE_STATUS_RUNNING:
        raise ConflictError("这条回复还在生成，不能克隆")
    base = (src.title or "").strip()
    if not base:
        first_users = await msg_repo.first_user_contents_for_conversations([conversation_id])
        raw = first_users.get(conversation_id) or ""
        if raw:
            base = fallback_title(raw)
    title = next_fork_title(base, await conv_repo.list_live_titles(user.user_id))
    # 克隆：有源钉则拷贝；源为存量 null 则拍当时账号默认。
    from agentcore.llm.model_profiles import LlmModelProfileService

    src_pin = getattr(src, "assembly_id", None) or None
    if src_pin is None:
        src_pin = await LlmModelProfileService(conv_repo._session).snapshot_default_profile_id(
            user.user_id
        )
    new_conv = await conv_repo.create(
        user_id=user.user_id,
        title=title,
        folder_id=src.folder_id,
        local_container_root_id=src.local_container_root_id,
        permission_axes=dict(src.permission_axes or {}),
        deep_research_auto=bool(getattr(src, "deep_research_auto", False)),
        assembly_id=src_pin,
        model_override=(
            dict(src.model_override)
            if isinstance(getattr(src, "model_override", None), dict)
            else None
        ),
    )
    count = await msg_repo.copy_through(
        conversation_id, new_conv.id, until_message_id=body.until_message_id
    )
    if count is None:
        raise NotFoundError("消息不存在")
    # Sidebar inserts this row into an infinite-stale cache — same preview
    # overlay as list/grouped, or the clone stays blank until a full refetch.
    previews = await msg_repo.previews_for_conversations([new_conv.id])
    return conversation_summary_from_orm(
        new_conv,
        message_count=count,
        last_message_preview=previews.get(new_conv.id),
    )


@router.get("/grouped", response_model=GroupedConversationsResponse)
async def list_conversations_grouped(
    user: AuthUser,
    conv_repo: ConversationRepository = Depends(get_conversation_repo),
    folder_repo: FolderRepository = Depends(get_folder_repo),
    msg_repo: MessageRepository = Depends(get_message_repo),
):
    """Folders + their conversations + the ungrouped remainder.

    Declared before ``/{conversation_id}`` so "grouped" isn't captured as an id.
    A conversation whose folder is missing/deleted falls back to ungrouped.

    列表已拆：这里只剩「当前这场 / 已打开的对话」的元数据用途，前端不再用它画列表。
    """
    folders = list(await folder_repo.list_by_user(user.user_id))
    conversations = await conv_repo.list_all_by_user(user.user_id)
    ids = [c.id for c in conversations]
    counts = await msg_repo.counts_for_conversations(ids)
    previews = await msg_repo.previews_for_conversations(ids)
    first_users = await _first_user_contents_for_untitled(msg_repo, conversations)
    unfolded = await _unfolded_counts(msg_repo, counts)

    buckets: dict[str, list[ConversationSummary]] = {f.id: [] for f in folders}
    ungrouped: list[ConversationSummary] = []
    for conv in conversations:
        summary = _summary_with_count(conv, counts, unfolded, previews, first_users)
        if conv.folder_id in buckets:
            buckets[conv.folder_id].append(summary)
        else:
            ungrouped.append(summary)

    return GroupedConversationsResponse(
        folders=[
            FolderGroup(
                id=f.id,
                name=f.name,
                mode="local" if f.local_root_id else "cloud",
                local_root_id=f.local_root_id,
                local_subpath=f.local_subpath,
                conversations=buckets[f.id],
            )
            for f in folders
        ],
        ungrouped=ungrouped,
    )


# --- 撤销删除（保留期内的恢复入口） ---
# Declared ahead of the ``/{conversation_id}`` matchers: FastAPI resolves in
# registration order, so a literal ``/trash`` segment must be registered first to win.
#
# Not to be confused with ``/{conversation_id}/trash`` (``routes/conversations/trash.py``),
# which is the workspace's own file soft-delete area.
#
# 「最近删除」列表与彻底删除已随对话列表一并下线；恢复保留——文件页删除后的撤销要用它，
# 也是「删除 Agent 后可恢复」这条决定的落点。


@router.post("/trash/{conversation_id}/restore", response_model=ConversationSummary)
async def restore_deleted_conversation(
    conversation_id: str,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
    msg_repo: MessageRepository = Depends(get_message_repo),
):
    """恢复一个已删对话：回到删除前的项目分组、权限状态与最近活动位置。

    Past retention the answer is 409, never a silent success — the transcript may
    already be gone. Losing the race with the purge sweep between the lookup and the
    conditional UPDATE surfaces the same way (「该对话已被清理」); that window is
    reported honestly rather than reconciled.

    Public share links revoked by the delete stay revoked (see
    :meth:`ConversationRepository.restore`) — the client says so instead of implying a
    live link came back.
    """
    conv = await repo.get_deleted_by_id(conversation_id, user_id=user.user_id)
    if not conv:
        raise NotFoundError("对话不存在或不在最近删除中")
    if conv.deleted_at <= retention_cutoff():
        raise ConflictError(f"该对话已超过 {settings.workspace_retention_days} 天保留期，无法恢复")

    restored = await repo.restore(
        conversation_id, user_id=user.user_id, not_before=retention_cutoff()
    )
    if restored is None:
        raise ConflictError("该对话已被清理，无法恢复")
    logger.info(
        "conversation.restored",
        conversation_id=conversation_id,
        user_id=user.user_id,
        folder_id=restored.folder_id,
    )
    counts = await msg_repo.counts_for_conversations([conversation_id])
    return conversation_summary_from_orm(restored, message_count=counts.get(conversation_id, 0))


@router.get("/{conversation_id}", response_model=ConversationSummary)
async def get_conversation(
    conversation_id: str,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
    msg_repo: MessageRepository = Depends(get_message_repo),
):
    conv = await repo.get_by_id(conversation_id, user_id=user.user_id)
    if not conv:
        raise NotFoundError("对话不存在")
    first_user = None
    if not (conv.title and str(conv.title).strip()):
        first_users = await msg_repo.first_user_contents_for_conversations([conversation_id])
        first_user = first_users.get(conversation_id)
    return _orm_summary(conv, first_user_message=first_user)


@router.post("/{conversation_id}/auto-title", response_model=AutoTitleResponse)
async def auto_title_conversation(
    conversation_id: str,
    body: AutoTitleRequest,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
):
    """Mint a conversation title from the first user message (await).

    Local sidecar has no cloud SSE ``title_generated`` path — the desktop calls this
    in parallel with the first local turn. Shares the same mint core as cloud
    ``schedule_title_generation`` (user message only; ``assistant_reply=""``).

    Already-titled conversations return the existing title without calling the LLM.
    Mint failure returns ``title=""`` (HTTP 200) and does not persist a fallback.
    """
    conv = await repo.get_by_id(conversation_id, user_id=user.user_id)
    if not conv:
        raise NotFoundError("对话不存在")
    existing = str(conv.title).strip() if conv.title else ""
    if existing:
        return AutoTitleResponse(title=existing)

    title = await mint_title_if_empty(
        conversation_id=conversation_id,
        user_id=user.user_id,
        user_message=body.user_message,
        sink=None,
    )
    # Empty string is a successful "no title yet" — not an HTTP error. Degraded
    # mints do not write ``conversations.title`` (so a later turn can retry).
    return AutoTitleResponse(title=title or "")


@router.put("/{conversation_id}/permission-axes", response_model=ConversationSummary)
async def set_permission_axes(
    conversation_id: str,
    body: PermissionAxesUpdate,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
):
    """Switch the conversation boundary (升到「这台电脑」/「完全权限」的确认由客户端负责).

    Takes effect on the next turn / durable resume (gate is built at turn entry).
    Body is ``{"boundary": "read" | "folder" | "computer" | "full"}``.
    """
    conv = await repo.get_by_id(conversation_id, user_id=user.user_id)
    if not conv:
        raise NotFoundError("对话不存在")
    await _require_conversation_write(conversation_id, user.user_id, repo._session)
    previous = dict(conv.permission_axes or {})
    next_axes = body.permission_axes.to_axes().to_dict()
    if previous != next_axes:
        updated = await repo.set_permission_axes(
            conversation_id, user_id=user.user_id, permission_axes=next_axes
        )
        if not updated:
            raise NotFoundError("对话不存在")
        conv = updated
        logger.info(
            "conversation.permission_axes_changed",
            conversation_id=conversation_id,
            previous=previous,
            permission_axes=next_axes,
        )
        from agentcore.runtime.audit.permission_events import (
            record_permission_axes_change,
        )

        await record_permission_axes_change(
            user_id=user.user_id,
            conversation_id=conversation_id,
            previous=previous,
            next_axes=next_axes,
        )
    return _orm_summary(conv)


@router.patch("/{conversation_id}", response_model=ConversationSummary)
async def update_conversation(
    conversation_id: str,
    body: UpdateConversationRequest,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
):
    # Patch only the fields the client sent: an omitted field is left untouched.
    fields = body.model_fields_set
    conv = await repo.get_by_id(conversation_id, user_id=user.user_id)
    if not conv:
        raise NotFoundError("对话不存在")
    shared_write = fields & {
        "title",
        "deep_research_auto",
        "assembly_id",
        "model_override",
    }
    if shared_write:
        await _require_conversation_write(conversation_id, user.user_id, repo._session)
    if "title" in fields and body.title is not None:
        conv = await repo.update_title(conversation_id, body.title, user_id=user.user_id)
    if "deep_research_auto" in fields and body.deep_research_auto is not None:
        updated = await repo.set_deep_research_auto(
            conversation_id, body.deep_research_auto, user_id=user.user_id
        )
        if updated:
            conv = updated
    # 换这场用的装配。显式 null 再钉当时星标。
    if "assembly_id" in fields:
        from agentcore.llm.model_profiles import LlmModelProfileService

        profile_svc = LlmModelProfileService(repo._session)
        profile_id = body.assembly_id
        if profile_id is None:
            profile_id = await profile_svc.snapshot_default_profile_id(user.user_id)
        else:
            profile_id = await profile_svc.ensure_profile_usable(
                user.user_id, profile_id
            )
        updated = await repo.set_model_profile(conversation_id, profile_id, user_id=user.user_id)
        if updated:
            conv = updated
    if "model_override" in fields:
        from agentcore.llm.model_profiles import LlmModelProfileService

        payload = None
        if body.model_override is not None:
            payload = await LlmModelProfileService(
                repo._session
            ).normalize_conversation_override(user.user_id, body.model_override)
            from agentcore.db.repositories import UserRepository
            from agentcore.llm.model_visibility import byok_refs_from_override

            await UserRepository(repo._session).enable_picker_refs(
                user.user_id, byok_refs_from_override(payload)
            )
        updated = await repo.set_model_override(
            conversation_id, payload, user_id=user.user_id
        )
        if updated:
            conv = updated
    return _orm_summary(conv)


@router.delete("/{conversation_id}", response_model=StatusResponse)
async def delete_conversation(
    conversation_id: str,
    user: AuthUser,
    repo: ConversationRepository = Depends(get_conversation_repo),
):
    """软删对话：保留期内可恢复（``POST …/trash/{id}/restore``）。

    What the restore brings back is the conversation row and its transcript, in the
    project / permission state it left in. What it does **not** bring back is
    listed below: the live sandbox / grant side-state torn down with it. Those are
    one-way on purpose, and the client says so — the copy on the confirm must not
    out-promise this function.
    """
    deleted = await repo.soft_delete(conversation_id, user_id=user.user_id)
    if not deleted:
        raise NotFoundError("对话不存在")
    # W3/P1: drop conversation external grants.
    from agentcore.workspace import grant_store

    await grant_store.clear_conversation(conversation_id)
    # L3 team-browser: tear down any live sandbox session (no-op when none exists;
    # teardown errors are swallowed+logged inside the registry, never fail the delete).
    from agentcore.runtime.browser import default_browser_session_registry

    await default_browser_session_registry().close(conversation_id)
    return StatusResponse()
