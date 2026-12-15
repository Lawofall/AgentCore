"""REST & SSE routes for the file-native Master + Dynamic Flat Agent architecture."""

from __future__ import annotations

import asyncio
import base64
import binascii
import json
import re
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Query, Response, status
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.agents.files import (
    AgentFileStore,
    IndexedDoc,
    default_workspace_dir,
    get_agent_file_store,
    path_locks,
)
from agentcore.agents.runner import AgentRunner, agent_runner
from agentcore.agents.service import AgentService
from agentcore.api.dependencies import AuthUser
from agentcore.api.schemas.agents import (
    AgentChatRequest,
    AgentConfigOut,
    AgentConfigPatch,
    AgentCreateRequest,
    AgentDetailResponse,
    AgentFilesListResponse,
    AgentInteractionRequest,
    AgentInteractionResponse,
    AgentListResponse,
    AgentMessageOut,
    AgentQueuedResponse,
    AgentResendRequest,
    AgentSettingsOut,
    AgentSettingsUpdateRequest,
    AgentStopResponse,
    AgentSummary,
    AgentUpdateRequest,
    AttachmentUploadRequest,
    AttachmentUploadResponse,
    IndexedFileOut,
    MarkdownDocOut,
    MarkdownDocPutRequest,
    MasterModelSlot,
    MessageSearchHitOut,
    MessageSearchResponse,
    ToolGroupInfo,
    WorkspaceEntryOut,
    WorkspaceListResponse,
)
from agentcore.core.errors import NotFoundError, ValidationError
from agentcore.core.types import new_id
from agentcore.db import get_session
from agentcore.db.models import Agent, AgentMessage
from agentcore.db.repositories._base import _UNSET
from agentcore.tools.switchboard import SWITCHES, switch_member_names

router = APIRouter(prefix="/agents", tags=["agents"])

_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._\u4e00-\u9fff-]+")
_MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024  # 20 MiB


def get_agent_runner() -> AgentRunner:
    """Dependency hook so tests can inject a custom :class:`AgentRunner`."""
    return agent_runner


def get_file_store(runner: AgentRunner = Depends(get_agent_runner)) -> AgentFileStore:
    return runner.file_store or get_agent_file_store()


def _validate_workspace_dir_input(raw: str | None) -> str | None:
    if raw is None or not raw.strip():
        return None
    candidate = Path(raw.strip()).expanduser().resolve()
    if candidate.exists() and not candidate.is_dir():
        raise ValidationError("工作目录路径指向了一个文件，请填目录路径")
    try:
        candidate.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise ValidationError(f"无法创建或访问该工作目录：{exc}") from exc
    return candidate.as_posix()


def _config_patch_to_dict(patch: AgentConfigPatch) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for field in patch.model_fields_set:
        val = getattr(patch, field)
        if field == "workspace_dir":
            out["workspace_dir"] = _validate_workspace_dir_input(val)
        elif field == "model_override":
            out["model_override"] = val.model_dump() if val is not None else None
        else:
            out[field] = val
    return out


def _to_agent_config_out(cfg: dict[str, Any]) -> AgentConfigOut:
    return AgentConfigOut(
        model_override=_parse_model_slot(cfg.get("model_override")),
        workspace_dir=cfg.get("workspace_dir"),
        disabled_tools=list(cfg.get("disabled_tools") or []),
        mcp_mode=cfg.get("mcp_mode") or "inherit",
        mcp_server_ids=list(cfg.get("mcp_server_ids") or []),
        inject_shared_memory=bool(cfg.get("inject_shared_memory", True)),
        allow_cross_agent_read=bool(cfg.get("allow_cross_agent_read", True)),
        master_accessible=bool(cfg.get("master_accessible", True)),
        max_steps=cfg.get("max_steps"),
    )


def _to_agent_summary(
    agent: Agent,
    runner: AgentRunner,
    *,
    file_store: AgentFileStore,
    user_id: str,
) -> AgentSummary:
    cfg = file_store.read_agent_config(user_id, agent.id, is_master=agent.is_master)
    return AgentSummary(
        id=agent.id,
        name=agent.name,
        is_master=agent.is_master,
        pinned=agent.pinned,
        has_unread=agent.has_unread,
        state=runner.hub.get_state(agent.id),
        queued_count=runner.hub.queued_count(agent.id),
        model_override=_parse_model_slot(cfg.get("model_override")),
        has_custom_config=file_store.has_custom_agent_config(
            user_id, agent.id, is_master=agent.is_master
        ),
        master_accessible=bool(cfg.get("master_accessible", True)),
        created_at=agent.created_at,
        updated_at=agent.updated_at,
    )


def _to_message_out(msg: AgentMessage) -> AgentMessageOut:
    return AgentMessageOut(
        id=msg.id,
        agent_id=msg.agent_id,
        role=msg.role,
        source=msg.source,
        status=msg.status,
        content=msg.content,
        attachments=list(msg.attachments or []),
        reasoning=msg.reasoning,
        tool_steps=list(msg.tool_steps or []),
        pending_interaction=msg.pending_interaction,
        usage=msg.usage,
        created_at=msg.created_at,
    )


def _to_indexed_out(doc: IndexedDoc) -> IndexedFileOut:
    return IndexedFileOut(
        name=doc.name,
        rel_path=doc.rel_path,
        description=doc.description,
        size_bytes=doc.size_bytes,
        mtime=doc.mtime,
    )


async def _sse_bytes(events: AsyncIterator[dict[str, Any]]) -> AsyncIterator[bytes]:
    async for ev in events:
        payload = json.dumps(ev, ensure_ascii=False)
        yield f"data: {payload}\n\n".encode("utf-8")


def _resolve_workspace_target(
    rel_path: str, *, root_dir: Path | None = None
) -> tuple[Path, Path, str]:
    root = (root_dir or default_workspace_dir()).resolve()
    cleaned = (rel_path or "").replace("\\", "/").strip().lstrip("/")
    if not cleaned:
        return root, root, ""
    target = (root / cleaned).resolve()
    try:
        rel = target.relative_to(root).as_posix()
    except ValueError as exc:
        raise ValidationError("路径超出全局默认工作目录范围") from exc
    return root, target, "" if rel == "." else rel


# --- Static / user-global endpoints (declared before /{agent_id}) ---


@router.get("/master", response_model=AgentSummary)
async def get_master_agent(
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentSummary:
    svc = AgentService(session, file_store=file_store)
    master = await svc.get_or_create_master(user.user_id)
    return _to_agent_summary(master, runner, file_store=file_store, user_id=user.user_id)


@router.get("", response_model=AgentListResponse)
async def list_agents(
    user: AuthUser,
    q: str | None = Query(default=None, max_length=200),
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentListResponse:
    svc = AgentService(session, file_store=file_store)
    master = await svc.get_or_create_master(user.user_id)
    rows = await svc.list_sidebar(user.user_id, query=q)
    return AgentListResponse(
        master_id=master.id,
        items=[
            _to_agent_summary(a, runner, file_store=file_store, user_id=user.user_id)
            for a in rows
        ],
    )


@router.post("", response_model=AgentSummary, status_code=status.HTTP_201_CREATED)
async def create_agent(
    body: AgentCreateRequest,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentSummary:
    cfg_dict = _config_patch_to_dict(body.config) if body.config is not None else None
    svc = AgentService(session, file_store=file_store)
    created = await svc.create_agent(
        user.user_id,
        name=body.name,
        agent_md=body.agent_md,
        pinned=body.pinned,
        config=cfg_dict,
    )
    return _to_agent_summary(created, runner, file_store=file_store, user_id=user.user_id)


@router.get("/search-messages", response_model=MessageSearchResponse)
async def search_agent_messages(
    user: AuthUser,
    q: str = Query(..., min_length=1, max_length=200),
    agent_id: str | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=50),
    session: AsyncSession = Depends(get_session),
    file_store: AgentFileStore = Depends(get_file_store),
) -> MessageSearchResponse:
    svc = AgentService(session, file_store=file_store)
    hits = await svc.search_messages(user.user_id, q, agent_id=agent_id, limit=limit)
    return MessageSearchResponse(
        query=q,
        items=[
            MessageSearchHitOut(
                message_id=h.message_id,
                agent_id=h.agent_id,
                agent_name=h.agent_name,
                role=h.role,
                snippet=h.content[:300],
                created_at=h.created_at,
            )
            for h in hits
        ],
    )


@router.get("/shared-memory", response_model=MarkdownDocOut)
async def get_shared_memory(
    user: AuthUser,
    file_store: AgentFileStore = Depends(get_file_store),
) -> MarkdownDocOut:
    file_store.ensure_user_layout(user.user_id)
    content = file_store.read_shared_md(user.user_id)
    return MarkdownDocOut(path="SHARED.md", content=content)


@router.put("/shared-memory", response_model=MarkdownDocOut)
async def put_shared_memory(
    body: MarkdownDocPutRequest,
    user: AuthUser,
    file_store: AgentFileStore = Depends(get_file_store),
) -> MarkdownDocOut:
    path = file_store.shared_md_path(user.user_id)
    async with path_locks.lock_path(path):
        file_store.write_shared_md(user.user_id, body.content)
    return MarkdownDocOut(path="SHARED.md", content=body.content)


@router.post("/attachments", response_model=AttachmentUploadResponse)
async def upload_attachment(
    body: AttachmentUploadRequest,
    user: AuthUser,
    file_store: AgentFileStore = Depends(get_file_store),
) -> AttachmentUploadResponse:
    file_store.ensure_user_layout(user.user_id)
    raw_b64 = body.content_base64.split(",", 1)[-1].strip()
    try:
        data = base64.b64decode(raw_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValidationError("附件 base64 编码无效") from exc
    if len(data) > _MAX_ATTACHMENT_BYTES:
        raise ValidationError("附件体积不能超过 20MB")
    raw_name = Path(body.name or "attachment.bin").name
    safe_name = _SAFE_FILENAME_RE.sub("_", raw_name).strip("._") or "attachment.bin"
    dest = file_store.attachments_dir(user.user_id) / f"{new_id()[:12]}_{safe_name}"
    await asyncio.to_thread(dest.write_bytes, data)
    return AttachmentUploadResponse(
        name=raw_name,
        path=dest.resolve().as_posix(),
        size_bytes=len(data),
        mime_type=body.mime_type,
    )


# --- Local per-user Agent settings (workspace_dir & optional master_model) ---


def _parse_model_slot(raw: object) -> MasterModelSlot | None:
    if isinstance(raw, dict) and isinstance(raw.get("model"), str) and raw["model"].strip():
        return MasterModelSlot(
            origin="platform" if raw.get("origin") == "platform" else "byok",
            model=raw["model"].strip(),
            provider_id=raw.get("provider_id"),
        )
    return None


def _build_settings_out(user_id: str, file_store: AgentFileStore) -> AgentSettingsOut:
    raw = file_store.read_user_settings(user_id)
    ws_custom = raw.get("workspace_dir") if isinstance(raw.get("workspace_dir"), str) else None
    return AgentSettingsOut(
        workspace_dir=ws_custom,
        effective_workspace_dir=file_store.resolve_workspace_dir(user_id).as_posix(),
        default_workspace_dir=default_workspace_dir().as_posix(),
        default_model=_parse_model_slot(raw.get("default_model")),
        master_model=_parse_model_slot(raw.get("master_model")),
        tool_groups=[
            ToolGroupInfo(
                id=s.id,
                label=s.label,
                summary=s.summary,
                note=s.note,
                tools=list(switch_member_names(s.id)),
            )
            for s in SWITCHES
        ],
    )


@router.get("/settings", response_model=AgentSettingsOut)
async def get_agent_settings(
    user: AuthUser,
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentSettingsOut:
    return _build_settings_out(user.user_id, file_store)


@router.put("/settings", response_model=AgentSettingsOut)
async def update_agent_settings(
    body: AgentSettingsUpdateRequest,
    user: AuthUser,
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentSettingsOut:
    current = file_store.read_user_settings(user.user_id)
    if "workspace_dir" in body.model_fields_set:
        validated = _validate_workspace_dir_input(body.workspace_dir)
        if validated is None:
            current.pop("workspace_dir", None)
        else:
            current["workspace_dir"] = validated
    if "default_model" in body.model_fields_set:
        if body.default_model is None:
            current.pop("default_model", None)
        else:
            current["default_model"] = body.default_model.model_dump()
    if "master_model" in body.model_fields_set:
        if body.master_model is None:
            current.pop("master_model", None)
        else:
            current["master_model"] = body.master_model.model_dump()
    path = file_store.settings_path(user.user_id)
    async with path_locks.lock_path(path):
        file_store.write_user_settings(user.user_id, current)
    return _build_settings_out(user.user_id, file_store)


# --- Local global default workspace browser (replaces legacy /files DB folders) ---


@router.get("/workspace", response_model=WorkspaceListResponse)
async def list_workspace_dir(
    user: AuthUser,
    path: str = Query(default=""),
    file_store: AgentFileStore = Depends(get_file_store),
) -> WorkspaceListResponse:
    root, target, rel = _resolve_workspace_target(
        path, root_dir=file_store.resolve_workspace_dir(user.user_id)
    )
    if not target.exists():
        raise NotFoundError("目录不存在")
    if not target.is_dir():
        raise ValidationError("目标路径不是目录")

    def _scan() -> list[WorkspaceEntryOut]:
        items: list[WorkspaceEntryOut] = []
        for entry in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
            if entry.name.startswith(".") and entry.name in (".git",):
                continue
            try:
                st = entry.stat()
            except OSError:
                continue
            items.append(
                WorkspaceEntryOut(
                    name=entry.name,
                    rel_path=entry.relative_to(root).as_posix(),
                    abs_path=entry.as_posix(),
                    is_dir=entry.is_dir(),
                    size_bytes=0 if entry.is_dir() else st.st_size,
                    mtime=st.st_mtime,
                )
            )
        return items

    entries = await asyncio.to_thread(_scan)
    return WorkspaceListResponse(root=root.as_posix(), rel_path=rel, entries=entries)


# --- Per-Agent endpoints ---


@router.get("/{agent_id}", response_model=AgentDetailResponse)
async def get_agent_detail(
    agent_id: str,
    user: AuthUser,
    limit: int = Query(default=200, ge=1, le=500),
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentDetailResponse:
    svc = AgentService(session, file_store=file_store)
    agent, messages = await svc.open_agent(user.user_id, agent_id, message_limit=limit)
    cfg = file_store.read_agent_config(user.user_id, agent.id, is_master=agent.is_master)
    eff_ws = file_store.resolve_agent_workspace_dir(
        user.user_id, agent.id, is_master=agent.is_master
    ).as_posix()
    return AgentDetailResponse(
        agent=_to_agent_summary(agent, runner, file_store=file_store, user_id=user.user_id),
        config=_to_agent_config_out(cfg),
        effective_workspace_dir=eff_ws,
        messages=[_to_message_out(m) for m in messages],
    )


@router.patch("/{agent_id}", response_model=AgentSummary)
async def update_agent(
    agent_id: str,
    body: AgentUpdateRequest,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentSummary:
    svc = AgentService(session, file_store=file_store)
    updated = await svc.update_agent(
        user.user_id,
        agent_id,
        name=body.name if "name" in body.model_fields_set and body.name is not None else _UNSET,
        pinned=body.pinned if "pinned" in body.model_fields_set and body.pinned is not None else _UNSET,
    )
    cfg_patch: dict[str, Any] = {}
    if "config" in body.model_fields_set and body.config is not None:
        cfg_patch.update(_config_patch_to_dict(body.config))
    if "model_override" in body.model_fields_set:
        cfg_patch["model_override"] = (
            body.model_override.model_dump() if body.model_override is not None else None
        )
    if cfg_patch:
        cfg_path = file_store.agent_config_path(
            user.user_id, updated.id, is_master=updated.is_master
        )
        async with path_locks.lock_path(cfg_path):
            file_store.update_agent_config(
                user.user_id, updated.id, cfg_patch, is_master=updated.is_master
            )
    return _to_agent_summary(updated, runner, file_store=file_store, user_id=user.user_id)


@router.delete("/{agent_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_agent(
    agent_id: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> Response:
    runner.hub.stop(agent_id, clear_queue=True)
    svc = AgentService(session, file_store=file_store)
    await svc.delete_agent(user.user_id, agent_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{agent_id}/files", response_model=AgentFilesListResponse)
async def list_agent_files(
    agent_id: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentFilesListResponse:
    svc = AgentService(session, file_store=file_store)
    agent = await svc.get_agent_or_404(user.user_id, agent_id)
    file_store.ensure_agent_layout(
        user.user_id, agent.id, name=agent.name, is_master=agent.is_master
    )
    docs, total = file_store.list_agent_memories(
        user.user_id, agent.id, is_master=agent.is_master
    )
    return AgentFilesListResponse(
        agent_md_path="AGENT.md",
        memories=[_to_indexed_out(d) for d in docs],
        memory_total=total,
    )


@router.get("/{agent_id}/files/{rel_path:path}", response_model=MarkdownDocOut)
async def read_agent_file(
    agent_id: str,
    rel_path: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    file_store: AgentFileStore = Depends(get_file_store),
) -> MarkdownDocOut:
    svc = AgentService(session, file_store=file_store)
    agent = await svc.get_agent_or_404(user.user_id, agent_id)
    file_store.ensure_agent_layout(
        user.user_id, agent.id, name=agent.name, is_master=agent.is_master
    )
    try:
        content = file_store.read_agent_file(
            user.user_id, agent.id, rel_path, is_master=agent.is_master
        )
    except FileNotFoundError as exc:
        raise NotFoundError("档案文件不存在") from exc
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc
    return MarkdownDocOut(path=rel_path, content=content)


@router.put("/{agent_id}/files/{rel_path:path}", response_model=MarkdownDocOut)
async def write_agent_file(
    agent_id: str,
    rel_path: str,
    body: MarkdownDocPutRequest,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    file_store: AgentFileStore = Depends(get_file_store),
) -> MarkdownDocOut:
    svc = AgentService(session, file_store=file_store)
    agent = await svc.get_agent_or_404(user.user_id, agent_id)
    target = file_store.agent_dir(user.user_id, agent.id, is_master=agent.is_master) / rel_path
    async with path_locks.lock_path(target):
        try:
            file_store.write_agent_file(
                user.user_id, agent.id, rel_path, body.content, is_master=agent.is_master
            )
        except ValueError as exc:
            raise ValidationError(str(exc)) from exc
    return MarkdownDocOut(path=rel_path, content=body.content)


@router.delete("/{agent_id}/files/{rel_path:path}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_agent_file(
    agent_id: str,
    rel_path: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    file_store: AgentFileStore = Depends(get_file_store),
) -> Response:
    svc = AgentService(session, file_store=file_store)
    agent = await svc.get_agent_or_404(user.user_id, agent_id)
    try:
        deleted = file_store.delete_agent_memory(
            user.user_id, agent.id, rel_path, is_master=agent.is_master
        )
    except ValueError as exc:
        raise ValidationError(str(exc)) from exc
    if not deleted:
        raise NotFoundError("记忆文件不存在")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{agent_id}/chat")
async def chat_with_agent(
    agent_id: str,
    body: AgentChatRequest,
    user: AuthUser,
    runner: AgentRunner = Depends(get_agent_runner),
):
    was_active = runner.hub.is_active(agent_id)
    if was_active:
        user_msg, depth = await runner.enqueue_turn(
            user.user_id,
            agent_id,
            body.content,
            source="user",
            attachments=body.attachments,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content=AgentQueuedResponse(
                queued=True, message_id=user_msg.id, queued_count=depth
            ).model_dump(),
        )

    stream = runner.hub.open_stream(agent_id)
    try:
        user_msg, _depth = await runner.enqueue_turn(
            user.user_id,
            agent_id,
            body.content,
            source="user",
            attachments=body.attachments,
        )
    except Exception:
        await stream.aclose()
        raise

    return StreamingResponse(
        _sse_bytes(stream),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Agent-User-Message-Id": user_msg.id,
        },
    )


@router.post("/{agent_id}/messages/{message_id}/resend")
async def resend_agent_message(
    agent_id: str,
    message_id: str,
    body: AgentResendRequest,
    user: AuthUser,
    runner: AgentRunner = Depends(get_agent_runner),
):
    """编辑重发 / 重新生成：砍掉这条消息之后的历史，然后把这一轮重新跑起来。

    返回 SSE（与 ``/chat`` 同构），因为截断后这一轮立刻开跑，客户端必须当场挂流，
    否则头几个 token 会丢。``X-Agent-Discarded`` 告诉客户端作废了几条后续消息。
    """
    stream = runner.hub.open_stream(agent_id)
    try:
        user_message_id, discarded = await runner.resend_turn(
            user.user_id,
            agent_id,
            message_id,
            mode=body.mode,
            content=body.content,
            attachments=body.attachments,
        )
    except Exception:
        await stream.aclose()
        raise

    return StreamingResponse(
        _sse_bytes(stream),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Agent-User-Message-Id": user_message_id,
            "X-Agent-Discarded": str(discarded),
        },
    )


@router.get("/{agent_id}/stream")
async def stream_agent(
    agent_id: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> StreamingResponse:
    svc = AgentService(session, file_store=file_store)
    await svc.get_agent_or_404(user.user_id, agent_id)
    stream = runner.hub.open_stream(agent_id)
    return StreamingResponse(
        _sse_bytes(stream),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/{agent_id}/stop", response_model=AgentStopResponse)
async def stop_agent(
    agent_id: str,
    user: AuthUser,
    session: AsyncSession = Depends(get_session),
    runner: AgentRunner = Depends(get_agent_runner),
    file_store: AgentFileStore = Depends(get_file_store),
) -> AgentStopResponse:
    svc = AgentService(session, file_store=file_store)
    await svc.get_agent_or_404(user.user_id, agent_id)
    stopped = runner.hub.stop(agent_id, clear_queue=False)
    return AgentStopResponse(stopped=stopped)


@router.post(
    "/{agent_id}/interactions/{interaction_id}",
    response_model=AgentInteractionResponse,
)
async def resolve_agent_interaction(
    agent_id: str,
    interaction_id: str,
    body: AgentInteractionRequest,
    user: AuthUser,
    runner: AgentRunner = Depends(get_agent_runner),
) -> AgentInteractionResponse:
    result = await runner.resolve_interaction(
        user.user_id, agent_id, interaction_id, body.response
    )
    return AgentInteractionResponse(**result)
