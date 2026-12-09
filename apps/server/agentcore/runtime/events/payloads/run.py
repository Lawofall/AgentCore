"""Turn-control and context SSE payload wire models (factories: ``runtime/events/run.py``)."""

from __future__ import annotations

from typing import Literal

from agentcore.runtime.events.payloads._base import WirePayload, absent
from agentcore.runtime.events.payloads.shared import CostBreakdown, UsageBreakdown

ContextChannel = Literal[
    "system",
    "tools",
    "history",
    "request",
    "materials",
    "workspace",
    "interjection",
]
ContextFidelity = Literal["", "pointer", "summarize", "pass_through"]


class ContextBlockWire(WirePayload):
    channel: ContextChannel
    heading: str
    body: str
    chars: int
    truncated: bool
    source_role: str
    source_run_id: str
    fidelity: ContextFidelity
    files: list[str]


class RunContextPayload(WirePayload):
    run_id: str
    agent_id: str
    blocks: list[ContextBlockWire]


class WorkspaceLockWaitPayload(WirePayload):
    conversation_id: str
    waiting: bool


class DeskProvisionWaitPayload(WirePayload):
    conversation_id: str
    waiting: bool


class UserInterjectionAttachment(WirePayload):
    """Attachment metadata on a mid-flight interjection (no inline text body)."""

    name: str
    workspace_path: str | None = absent()
    binary: bool = False


class UserInterjectionAgentMention(WirePayload):
    """Soft mention chip on a mid-flight interjection."""

    agent_id: str
    role: str


class UserInterjectionPayload(WirePayload):
    """Mid-flight user interjection into a live turn (classic steer)."""

    interjection_id: str
    execution_id: str
    content: str
    status: Literal["received", "injected", "addressed", "queued", "failed"]
    note: str | None = absent()
    attachments: list[UserInterjectionAttachment] | None = absent()
    agent_mentions: list[UserInterjectionAgentMention] | None = absent()
    user_message_id: str | None = absent()


class TurnQueuedPayload(WirePayload):
    """FIFO queue ack on the send SSE while another turn is in-flight."""

    queue_id: str
    position: int
    queue_depth: int
    conversation_id: str
    degraded_from: Literal["steer"] | None = absent()


class MessageAttachment(WirePayload):
    """Same fields as REST ``QueuedTurnItem`` / send-turn ``MessageAttachment``."""

    name: str
    path: str
    text: str = ""
    truncated: bool = False
    kind: Literal["file", "dir", "conversation", "document"] = "file"
    conversation_id: str | None = None
    document_id: str | None = None
    binary: bool = False
    workspace_path: str | None = None


class AgentMention(WirePayload):
    """Same fields as REST ``QueuedTurnItem.agent_mentions`` / ``AgentMention``."""

    agent_id: str
    role: str


class TurnQueueStartedPayload(WirePayload):
    """FIFO dequeue, early timeline insert for connections that already have this frame."""

    queue_id: str
    conversation_id: str
    remaining_depth: int
    content: str
    user_message_id: str | None = absent()
    attachments: list[MessageAttachment] | None = absent()
    agent_mentions: list[AgentMention] | None = absent()


class TurnQueueCancelledPayload(WirePayload):
    """Per-item queue cancel ack (multi-client UI clear)."""

    queue_id: str
    conversation_id: str


class ResumeDeferredPayload(WirePayload):
    """Cold resume deferred while a live turn holds the slot."""

    message_id: str
    conversation_id: str
    busy_reason: Literal["wrap_up", "live_turn"]


class ResumeSettledPayload(WirePayload):
    """Cold resume that found its frame already consumed."""

    message_id: str
    conversation_id: str
    kind: Literal["ask_user"]
    checkpoint_id: str
    decision: str
    decided_at: str
    turn_status: Literal["running", "complete", "incomplete", "failed", "unknown"]


__all__ = [
    "AgentMention",
    "ContextBlockWire",
    "ContextChannel",
    "ContextFidelity",
    "CostBreakdown",
    "DeskProvisionWaitPayload",
    "MessageAttachment",
    "ResumeDeferredPayload",
    "ResumeSettledPayload",
    "RunContextPayload",
    "TurnQueueCancelledPayload",
    "TurnQueueStartedPayload",
    "TurnQueuedPayload",
    "UsageBreakdown",
    "UserInterjectionAgentMention",
    "UserInterjectionAttachment",
    "UserInterjectionPayload",
    "WorkspaceLockWaitPayload",
]
