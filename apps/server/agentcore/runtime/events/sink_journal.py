"""DURABLE journal persist path for EventSink."""

from __future__ import annotations

import asyncio
from typing import Any

from agentcore.runtime.events.journal_config import (
    _JOURNAL_EVENT_TYPES,
    _JOURNAL_SURFACE_TYPES,
    journal_payload_for_persist,
)
from agentcore.runtime.events.types import EventType, SSEEvent
from agentcore.runtime.facts import Fact, record_turn_fact


class SinkJournalMixin:
    """Append DURABLE facts to the turn journal (sink-lifetime independent)."""

    _journal: list[dict[str, Any]]
    _message_id: str | None
    _conversation_id: str | None

    def _persist_durable_closed(self, event: SSEEvent) -> None:
        """Journal-only path after sink.close — no history / SSE / process lane."""
        if event.type not in _JOURNAL_EVENT_TYPES:
            return
        self._schedule_durable_persist(event)

    def _schedule_durable_persist(
        self, event: SSEEvent
    ) -> asyncio.Future[int | None] | None:
        """Append a DURABLE fact to the turn journal."""
        persist_payload = journal_payload_for_persist(event.type.value, event.payload)
        self._journal.append(
            {
                "type": event.type.value,
                "payload": persist_payload,
                "timestamp": event.timestamp,
            }
        )
        return record_turn_fact(
            Fact(
                kind=event.type.value,
                payload=persist_payload,
                ts=event.timestamp,
            )
        )

    def seed_journal(self, events: list[dict[str, Any]]) -> None:
        self._journal.extend(events)

    def execution_journal(self) -> list[dict[str, Any]] | None:
        has_surface = any(e["type"] in _JOURNAL_SURFACE_TYPES for e in self._journal)
        return self._journal if has_surface else None

    def captain_context(self) -> list[dict[str, Any]] | None:
        found = False
        blocks: list[dict[str, Any]] = []
        for e in self._journal:
            payload = e.get("payload") or {}
            if e.get("type") == EventType.RUN_CONTEXT.value:
                found = True
                blocks.extend(payload.get("blocks") or [])
        return blocks if found else None
