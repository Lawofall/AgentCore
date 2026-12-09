"""SSE event type definitions and EventSink.

Events flow from the engine → asyncio.Queue → SSE StreamingResponse → client.
The EventSink decouples execution from delivery (backpressure-safe).

→ 见设计: docs/03-AI核心/执行引擎架构设计.md §二（SSE 事件协议）
"""

from __future__ import annotations

from agentcore.runtime.events.browser import browser_live_frame, browser_live_status
from agentcore.runtime.events.chat import (
    citations_event,
    content_delta,
    content_reset,
    error_event,
    evidence_ledger_event,
    message_end,
    message_start,
    reasoning_delta,
    title_generated,
    tool_progress,
    tool_use_end,
    tool_use_progress,
    tool_use_start,
    turn_saved,
    turn_warning,
    window_prompt,
)
from agentcore.runtime.events.conversation_hub import (
    ConversationStreamHub,
    ConversationWatcher,
    conversation_streams,
    publish_conversation_signal,
)
from agentcore.runtime.events.desktop import (
    external_mount_required,
    host_op_required,
    mcp_op_required,
)
from agentcore.runtime.events.interaction import (
    approval_required,
    approval_resolved,
    checkpoint_required,
    checkpoint_resolved,
    interaction_orphaned,
)
from agentcore.runtime.events.journal_config import (
    _JOURNAL_EVENT_TYPES,
    _JOURNAL_SURFACE_TYPES,
)
from agentcore.runtime.events.resume import resume_deferred, resume_settled
from agentcore.runtime.events.run import (
    desk_provision_wait,
    run_context,
    turn_queue_cancelled,
    turn_queue_started,
    turn_queued,
    user_interjection,
    workspace_lock_wait,
)
from agentcore.runtime.events.sink import EventSink, SinkSubscription
from agentcore.runtime.events.types import EventType, FinishReason, SSEEvent
from agentcore.runtime.events.workspace import (
    auto_folder_created,
    workspace_op_required,
)

__all__ = [
    "EventType",
    "FinishReason",
    "SSEEvent",
    "EventSink",
    "SinkSubscription",
    "ConversationStreamHub",
    "ConversationWatcher",
    "conversation_streams",
    "publish_conversation_signal",
    "_JOURNAL_EVENT_TYPES",
    "_JOURNAL_SURFACE_TYPES",
    "message_start",
    "content_delta",
    "content_reset",
    "reasoning_delta",
    "tool_progress",
    "tool_use_progress",
    "tool_use_start",
    "tool_use_end",
    "citations_event",
    "evidence_ledger_event",
    "approval_required",
    "approval_resolved",
    "checkpoint_required",
    "checkpoint_resolved",
    "workspace_op_required",
    "browser_live_frame",
    "browser_live_status",
    "external_mount_required",
    "host_op_required",
    "mcp_op_required",
    "auto_folder_created",
    "message_end",
    "window_prompt",
    "error_event",
    "title_generated",
    "turn_saved",
    "turn_warning",
    "run_context",
    "interaction_orphaned",
    "workspace_lock_wait",
    "desk_provision_wait",
    "user_interjection",
    "turn_queued",
    "turn_queue_started",
    "turn_queue_cancelled",
    "resume_deferred",
    "resume_settled",
]
