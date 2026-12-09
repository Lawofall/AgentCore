"""Turn terminal-state read path — single source for stream/outcome termination."""

from __future__ import annotations

from enum import StrEnum
from typing import Any

from agentcore.runtime.events.types import EventType, FinishReason
from agentcore.runtime.turn.outcome import (
    PRODUCED_OUTCOMES,
    TurnOutcome,
    coerce_produced_outcome,
    resolve_turn_outcome,
)


class RunPhase(StrEnum):
    """Lifecycle phase for a single-agent turn execution."""

    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


TERMINAL_PHASES = frozenset({RunPhase.COMPLETED, RunPhase.FAILED, RunPhase.CANCELLED})

# Empty in single-agent mode (retained as empty frozensets for narrow call sites).
RUN_CLOSE_EVENT_TYPES: frozenset[EventType] = frozenset()
RUN_PRODUCT_EVENT_TYPES: frozenset[EventType] = frozenset()
RUN_STREAM_FLUSH_EVENT_TYPES: frozenset[EventType] = frozenset()

# Live SSE backpressure: fluency may drop; terminal settle frames must ride the connection.
LIVE_SETTLE_EVENT_TYPES: frozenset[EventType] = frozenset(
    {
        EventType.MESSAGE_END,
        EventType.ERROR,
    }
)


def is_run_phase_terminal(phase: object) -> bool:
    return phase in TERMINAL_PHASES


def is_run_close_event(event_type: object) -> bool:
    return event_type in RUN_CLOSE_EVENT_TYPES


def is_run_product_event(event_type: object) -> bool:
    return event_type in RUN_PRODUCT_EVENT_TYPES


def is_run_stream_flush_event(event_type: object) -> bool:
    return event_type in RUN_STREAM_FLUSH_EVENT_TYPES


def is_live_settle_event(event_type: object) -> bool:
    return event_type in LIVE_SETTLE_EVENT_TYPES


def is_gate_pause_finish(finish_reason: object) -> bool:
    """True when the stream closed as a gate pause (outcome stays ``None``)."""
    raw = getattr(finish_reason, "value", finish_reason)
    return raw == FinishReason.PAUSED.value


__all__ = [
    "FinishReason",
    "LIVE_SETTLE_EVENT_TYPES",
    "PRODUCED_OUTCOMES",
    "RUN_CLOSE_EVENT_TYPES",
    "RUN_PRODUCT_EVENT_TYPES",
    "RUN_STREAM_FLUSH_EVENT_TYPES",
    "RunPhase",
    "TERMINAL_PHASES",
    "TurnOutcome",
    "coerce_produced_outcome",
    "is_gate_pause_finish",
    "is_live_settle_event",
    "is_run_close_event",
    "is_run_phase_terminal",
    "is_run_product_event",
    "is_run_stream_flush_event",
    "resolve_turn_outcome",
]
