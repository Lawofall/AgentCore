"""User-interaction SSE event factories (approval / checkpoint / escalation)."""

from __future__ import annotations

from typing import Any

from agentcore.runtime.checkpoints import AskCheckpointIntent
from agentcore.runtime.events.types import EventType, SSEEvent


def approval_required(
    *,
    approval_id: str,
    conversation_id: str,
    tool_call_id: str,
    tool_name: str,
    arguments: dict[str, Any],
) -> SSEEvent:
    return SSEEvent(
        type=EventType.APPROVAL_REQUIRED,
        payload={
            "approval_id": approval_id,
            "conversation_id": conversation_id,
            "tool_call_id": tool_call_id,
            "tool_name": tool_name,
            "arguments": arguments,
        },
    )


def approval_resolved(*, approval_id: str, tool_call_id: str, decision: str) -> SSEEvent:
    return SSEEvent(
        type=EventType.APPROVAL_RESOLVED,
        payload={
            "approval_id": approval_id,
            "tool_call_id": tool_call_id,
            "decision": decision,
        },
    )


def checkpoint_required(
    *,
    checkpoint_id: str,
    conversation_id: str,
    question: str,
    questions: list[dict[str, Any]] | None = None,
    intent: AskCheckpointIntent | None = None,
) -> SSEEvent:
    payload: dict[str, Any] = {
        "checkpoint_id": checkpoint_id,
        "conversation_id": conversation_id,
        "question": question,
        "questions": questions or [],
    }
    if intent is not None:
        payload["intent"] = intent
    return SSEEvent(type=EventType.CHECKPOINT_REQUIRED, payload=payload)


def checkpoint_resolved(
    *, checkpoint_id: str, decision: str, note: str = "", selected: list[str] | None = None
) -> SSEEvent:
    return SSEEvent(
        type=EventType.CHECKPOINT_RESOLVED,
        payload={
            "checkpoint_id": checkpoint_id,
            "decision": decision,
            "note": note,
            "selected": selected or [],
        },
    )


def interaction_orphaned(
    *, interaction_id: str, kind: str, reason: str | None = None
) -> SSEEvent:
    """pending 交互失效。``kind`` 为热路 live kind。"""
    payload: dict[str, Any] = {"interaction_id": interaction_id, "kind": kind}
    text = (reason or "").strip()
    if text:
        payload["reason"] = text
    return SSEEvent(
        type=EventType.INTERACTION_ORPHANED,
        payload=payload,
    )
