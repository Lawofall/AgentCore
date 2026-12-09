"""Turn-control and context SSE event factories."""

from __future__ import annotations

from typing import Any

from agentcore.runtime.events.types import EventType, SSEEvent


def _wire_cost(cost: dict[str, Any] | None) -> dict[str, Any]:
    """SSE cost object: money keys + pricing_source; strip ledger-only fields."""
    if cost is None:
        return {
            "input": 0,
            "cached": 0,
            "output": 0,
            "total": 0,
            "currency": "CNY",
            "pricing_source": "curated",
        }
    out: dict[str, Any] = {
        "input": int(cost.get("input", 0) or 0),
        "cached": int(cost.get("cached", 0) or 0),
        "output": int(cost.get("output", 0) or 0),
        "total": int(cost.get("total", 0) or 0),
        "currency": str(cost.get("currency") or "CNY"),
        "pricing_source": str(cost.get("pricing_source") or "curated"),
    }
    if cost.get("estimated_total") is not None:
        out["estimated_total"] = int(cost["estimated_total"])
        out["estimated_currency"] = str(cost.get("estimated_currency") or out["currency"])
    elif str(cost.get("credential_source") or "") == "user" and out["total"] > 0:
        out["estimated_total"] = out["total"]
        out["estimated_currency"] = out["currency"]
    return out


def _wire_usage(usage: dict[str, Any] | None) -> dict[str, Any] | None:
    """Short-key usage, or None when nothing was spent yet."""
    if not usage:
        return None
    wired = {
        "input": int(usage.get("input", 0) or 0),
        "output": int(usage.get("output", 0) or 0),
        "reasoning": int(usage.get("reasoning", 0) or 0),
        "cache_hit": int(usage.get("cache_hit", 0) or 0),
        "cache_miss": int(usage.get("cache_miss", 0) or 0),
    }
    last = usage.get("last_prompt")
    if last:
        wired["last_prompt"] = int(last)
    if wired["input"] or wired["output"]:
        return wired
    return None


def run_context(run_id: str, agent_id: str, blocks: list[dict[str, Any]]) -> SSEEvent:
    return SSEEvent(
        type=EventType.RUN_CONTEXT,
        payload={"run_id": run_id, "agent_id": agent_id, "blocks": blocks},
    )


def workspace_lock_wait(*, conversation_id: str, waiting: bool) -> SSEEvent:
    """Same-folder write-lock wait heartbeat."""
    return SSEEvent(
        type=EventType.WORKSPACE_LOCK_WAIT,
        payload={"conversation_id": conversation_id, "waiting": waiting},
    )


def desk_provision_wait(*, conversation_id: str, waiting: bool) -> SSEEvent:
    """Cloud desk provisioning wait heartbeat."""
    return SSEEvent(
        type=EventType.DESK_PROVISION_WAIT,
        payload={"conversation_id": conversation_id, "waiting": waiting},
    )


def user_interjection(
    *,
    interjection_id: str,
    execution_id: str,
    content: str,
    status: str = "received",
    note: str | None = None,
    attachments: list[dict[str, Any]] | None = None,
    agent_mentions: list[dict[str, Any]] | None = None,
    user_message_id: str | None = None,
) -> SSEEvent:
    """Mid-flight user interjection into a live turn (classic steer)."""
    from agentcore.core.mentions import wire_agent_mentions

    payload: dict[str, Any] = {
        "interjection_id": interjection_id,
        "execution_id": execution_id,
        "content": content,
        "status": status,
    }
    if note is not None and note.strip():
        payload["note"] = note.strip()
    if attachments:
        payload["attachments"] = attachments
    mentions = wire_agent_mentions(agent_mentions)
    if mentions:
        payload["agent_mentions"] = mentions
    umid = (user_message_id or "").strip()
    if umid:
        payload["user_message_id"] = umid
    return SSEEvent(type=EventType.USER_INTERJECTION, payload=payload)


def turn_queued(
    *,
    queue_id: str,
    position: int,
    queue_depth: int,
    conversation_id: str,
    degraded_from: str | None = None,
) -> SSEEvent:
    """FIFO queue ack on the send SSE while another turn is in-flight."""
    payload: dict[str, Any] = {
        "queue_id": queue_id,
        "position": position,
        "queue_depth": queue_depth,
        "conversation_id": conversation_id,
    }
    if degraded_from is not None:
        payload["degraded_from"] = degraded_from
    return SSEEvent(type=EventType.TURN_QUEUED, payload=payload)


def turn_queue_started(
    *,
    queue_id: str,
    conversation_id: str,
    remaining_depth: int,
    content: str,
    user_message_id: str | None = None,
    attachments: list[dict[str, Any]] | None = None,
    agent_mentions: list[dict[str, Any]] | None = None,
) -> SSEEvent:
    """FIFO dequeue start frame (precedes ``message_start``)."""
    from agentcore.core.mentions import wire_agent_mentions

    payload: dict[str, Any] = {
        "queue_id": queue_id,
        "conversation_id": conversation_id,
        "remaining_depth": remaining_depth,
        "content": content,
    }
    umid = (user_message_id or "").strip()
    if umid:
        payload["user_message_id"] = umid
    if attachments:
        payload["attachments"] = attachments
    mentions = wire_agent_mentions(agent_mentions)
    if mentions:
        payload["agent_mentions"] = mentions
    return SSEEvent(type=EventType.TURN_QUEUE_STARTED, payload=payload)


def turn_queue_cancelled(*, queue_id: str, conversation_id: str) -> SSEEvent:
    """Per-item queue cancel ack (multi-client UI clear)."""
    return SSEEvent(
        type=EventType.TURN_QUEUE_CANCELLED,
        payload={"queue_id": queue_id, "conversation_id": conversation_id},
    )
