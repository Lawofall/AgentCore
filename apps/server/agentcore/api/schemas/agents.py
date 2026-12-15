"""Pydantic v2 request/response schemas for ``/v1/agents`` and local workspace browsing."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

AgentLiveStateOut = Literal["idle", "running", "waiting_user"]
AgentMcpMode = Literal["inherit", "selected", "none"]


class MasterModelSlot(BaseModel):
    origin: Literal["platform", "byok"]
    model: str = Field(..., min_length=1, max_length=200)
    provider_id: str | None = None


class ToolGroupInfo(BaseModel):
    id: str
    label: str
    summary: str
    note: str | None = None
    tools: list[str] = Field(default_factory=list)


class AgentConfigOut(BaseModel):
    model_override: MasterModelSlot | None = None
    workspace_dir: str | None = None
    disabled_tools: list[str] = Field(default_factory=list)
    mcp_mode: AgentMcpMode = "inherit"
    mcp_server_ids: list[str] = Field(default_factory=list)
    inject_shared_memory: bool = True
    allow_cross_agent_read: bool = True
    master_accessible: bool = True
    max_steps: int | None = None


class AgentConfigPatch(BaseModel):
    model_override: MasterModelSlot | None = None
    workspace_dir: str | None = None
    disabled_tools: list[str] | None = None
    mcp_mode: AgentMcpMode | None = None
    mcp_server_ids: list[str] | None = None
    inject_shared_memory: bool | None = None
    allow_cross_agent_read: bool | None = None
    master_accessible: bool | None = None
    max_steps: int | None = Field(default=None, ge=5, le=100)


class AgentSummary(BaseModel):
    id: str
    name: str
    is_master: bool
    pinned: bool
    has_unread: bool
    state: AgentLiveStateOut = "idle"
    queued_count: int = 0
    model_override: MasterModelSlot | None = None
    has_custom_config: bool = False
    master_accessible: bool = True
    created_at: datetime
    updated_at: datetime


class AgentCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    agent_md: str | None = None
    pinned: bool = False
    config: AgentConfigPatch | None = None


class AgentListResponse(BaseModel):
    master_id: str
    items: list[AgentSummary]


class AgentMessageOut(BaseModel):
    id: str
    agent_id: str
    role: str
    source: str
    status: str
    content: str
    attachments: list[dict[str, Any]] = Field(default_factory=list)
    reasoning: str | None = None
    tool_steps: list[dict[str, Any]] = Field(default_factory=list)
    pending_interaction: dict[str, Any] | None = None
    usage: dict[str, Any] | None = None
    created_at: datetime


class AgentDetailResponse(BaseModel):
    agent: AgentSummary
    config: AgentConfigOut
    effective_workspace_dir: str
    messages: list[AgentMessageOut]


class AgentUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    pinned: bool | None = None
    model_override: MasterModelSlot | None = None
    config: AgentConfigPatch | None = None


class AgentChatRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=100_000)
    attachments: list[dict[str, Any]] = Field(default_factory=list)


class AgentResendRequest(BaseModel):
    """编辑重发（``replace``）或重新生成（``regenerate``）。

    两种模式共用一条写入原语：砍掉锚点之后的历史再把这一轮排队。``replace`` 用
    ``content`` 替换用户那条消息本身；``regenerate`` 不需要内容，锚点是助手回复。
    """

    mode: Literal["replace", "regenerate"] = "replace"
    content: str = Field(default="", max_length=100_000)
    attachments: list[dict[str, Any]] = Field(default_factory=list)


class AgentQueuedResponse(BaseModel):
    queued: bool = True
    message_id: str
    queued_count: int


class AgentStopResponse(BaseModel):
    stopped: bool


class AgentInteractionRequest(BaseModel):
    response: dict[str, Any] = Field(default_factory=dict)


class AgentInteractionResponse(BaseModel):
    mode: Literal["resumed", "continued"]
    interaction_id: str
    message_id: str | None = None
    queued: int | None = None


class MarkdownDocOut(BaseModel):
    path: str
    content: str


class MarkdownDocPutRequest(BaseModel):
    content: str


class IndexedFileOut(BaseModel):
    name: str
    rel_path: str
    description: str
    size_bytes: int
    mtime: float


class AgentFilesListResponse(BaseModel):
    agent_md_path: str
    memories: list[IndexedFileOut]
    memory_total: int


class MessageSearchHitOut(BaseModel):
    message_id: str
    agent_id: str
    agent_name: str
    role: str
    snippet: str
    created_at: datetime


class MessageSearchResponse(BaseModel):
    query: str
    items: list[MessageSearchHitOut]


class AttachmentUploadRequest(BaseModel):
    name: str = Field(default="attachment.bin", max_length=255)
    content_base64: str = Field(..., min_length=1)
    mime_type: str | None = None


class AttachmentUploadResponse(BaseModel):
    name: str
    path: str
    size_bytes: int
    mime_type: str | None = None


class WorkspaceEntryOut(BaseModel):
    name: str
    rel_path: str
    abs_path: str
    is_dir: bool
    size_bytes: int = 0
    mtime: float = 0.0


class WorkspaceListResponse(BaseModel):
    root: str
    rel_path: str
    entries: list[WorkspaceEntryOut]


class AgentSettingsOut(BaseModel):
    workspace_dir: str | None = None
    effective_workspace_dir: str
    default_workspace_dir: str
    default_model: MasterModelSlot | None = None
    master_model: MasterModelSlot | None = None
    tool_groups: list[ToolGroupInfo] = Field(default_factory=list)


class AgentSettingsUpdateRequest(BaseModel):
    workspace_dir: str | None = None
    default_model: MasterModelSlot | None = None
    master_model: MasterModelSlot | None = None
