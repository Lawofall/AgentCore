"""In-process Agent execution hub: per-agent FIFO queue, live SSE broadcast, and suspension."""

from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal

AgentLiveState = Literal["idle", "running", "waiting_user"]
TurnJob = Callable[[], Awaitable[None]]


@dataclass
class _AgentSlot:
    queue: deque[TurnJob] = field(default_factory=deque)
    worker_task: asyncio.Task[None] | None = None
    active_turn_task: asyncio.Task[None] | None = None
    state: AgentLiveState = "idle"
    active_message_id: str | None = None
    turn_buffer: list[dict[str, Any]] = field(default_factory=list)
    subscribers: set[asyncio.Queue[dict[str, Any] | None]] = field(default_factory=set)
    pending_interactions: dict[str, asyncio.Future[dict[str, Any]]] = field(default_factory=dict)


class AgentRunHub:
    """Coordinates serial per-agent FIFO turns, parallel cross-agent execution, and live streaming."""

    def __init__(self) -> None:
        self._slots: dict[str, _AgentSlot] = {}

    def _slot(self, agent_id: str) -> _AgentSlot:
        slot = self._slots.get(agent_id)
        if slot is None:
            slot = _AgentSlot()
            self._slots[agent_id] = slot
        return slot

    # --- State queries ---

    def get_state(self, agent_id: str) -> AgentLiveState:
        slot = self._slots.get(agent_id)
        return slot.state if slot is not None else "idle"

    def queued_count(self, agent_id: str) -> int:
        slot = self._slots.get(agent_id)
        return len(slot.queue) if slot is not None else 0

    def active_message_id(self, agent_id: str) -> str | None:
        slot = self._slots.get(agent_id)
        return slot.active_message_id if slot is not None else None

    def all_states(self) -> dict[str, AgentLiveState]:
        return {aid: slot.state for aid, slot in self._slots.items() if slot.state != "idle"}

    def is_active(self, agent_id: str) -> bool:
        slot = self._slots.get(agent_id)
        if slot is None:
            return False
        if slot.state != "idle" or slot.queue:
            return True
        return slot.worker_task is not None and not slot.worker_task.done()

    def has_subscribers(self, agent_id: str) -> bool:
        slot = self._slots.get(agent_id)
        return bool(slot and slot.subscribers)

    # --- Per-agent FIFO scheduling ---

    def enqueue(self, agent_id: str, job: TurnJob) -> int:
        """Append ``job`` to ``agent_id``'s serial FIFO queue and ensure its worker loop runs.

        Returns the queue depth after enqueue (0 if immediately picked up or count waiting).
        """
        slot = self._slot(agent_id)
        slot.queue.append(job)
        if slot.worker_task is None or slot.worker_task.done():
            slot.worker_task = asyncio.create_task(
                self._drain(agent_id), name=f"agent-fifo-{agent_id[:8]}"
            )
        return len(slot.queue)

    async def _drain(self, agent_id: str) -> None:
        slot = self._slot(agent_id)
        while slot.queue:
            job = slot.queue.popleft()
            turn_task = asyncio.create_task(job(), name=f"agent-turn-{agent_id[:8]}")
            slot.active_turn_task = turn_task
            try:
                await turn_task
            except asyncio.CancelledError:
                pass
            except Exception:
                # Runner owns error logging & error event emission.
                pass
            finally:
                slot.active_turn_task = None
                if slot.state != "idle":
                    slot.state = "idle"
                    slot.active_message_id = None
                    self._close_subscribers(slot)
        slot.worker_task = None

    def stop(self, agent_id: str, *, clear_queue: bool = False) -> bool:
        """Cancel the currently running turn for ``agent_id``."""
        slot = self._slots.get(agent_id)
        if slot is None:
            return False
        if clear_queue:
            slot.queue.clear()
        for fut in list(slot.pending_interactions.values()):
            if not fut.done():
                fut.cancel()
        slot.pending_interactions.clear()
        if slot.active_turn_task is not None and not slot.active_turn_task.done():
            slot.active_turn_task.cancel()
            return True
        return False

    # --- Turn lifecycle & SSE broadcast ---

    def begin_turn(self, agent_id: str, message_id: str) -> None:
        slot = self._slot(agent_id)
        slot.state = "running"
        slot.active_message_id = message_id
        slot.turn_buffer = []
        self.publish(agent_id, {"type": "turn_start", "message_id": message_id})

    def publish(self, agent_id: str, event: dict[str, Any]) -> None:
        slot = self._slot(agent_id)
        slot.turn_buffer.append(event)
        for q in list(slot.subscribers):
            q.put_nowait(event)

    def finish_turn(self, agent_id: str, terminal_event: dict[str, Any] | None = None) -> None:
        """Atomically emit the terminal SSE event (if any), clear turn state, and close subscribers."""
        slot = self._slot(agent_id)
        if terminal_event is not None:
            self.publish(agent_id, terminal_event)
        slot.state = "idle"
        slot.active_message_id = None
        self._close_subscribers(slot)
        slot.turn_buffer = []

    def end_turn(self, agent_id: str) -> None:
        self.finish_turn(agent_id)

    def _close_subscribers(self, slot: _AgentSlot) -> None:
        for q in list(slot.subscribers):
            q.put_nowait(None)

    def open_stream(self, agent_id: str) -> AsyncIterator[dict[str, Any]]:
        """Register a subscriber synchronously (race-free before ``enqueue``) and return its iterator."""
        slot = self._slot(agent_id)
        q: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        snapshot = list(slot.turn_buffer)
        slot.subscribers.add(q)

        async def _gen() -> AsyncIterator[dict[str, Any]]:
            try:
                for item in snapshot:
                    yield item
                    if item.get("type") in ("turn_end", "error"):
                        return
                if not self.is_active(agent_id) and not snapshot:
                    return
                while True:
                    item = await q.get()
                    if item is None:
                        return
                    yield item
                    if item.get("type") in ("turn_end", "error"):
                        return
            finally:
                slot.subscribers.discard(q)

        return _gen()

    async def subscribe(self, agent_id: str) -> AsyncIterator[dict[str, Any]]:
        """Replay buffered events of the active turn, then stream live events until turn end."""
        async for event in self.open_stream(agent_id):
            yield event

    # --- In-process interaction suspend/resume ---

    async def suspend_for_interaction(
        self,
        agent_id: str,
        *,
        interaction_id: str,
        kind: Literal["ask_user", "approval"],
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        slot = self._slot(agent_id)
        loop = asyncio.get_running_loop()
        fut: asyncio.Future[dict[str, Any]] = loop.create_future()
        slot.pending_interactions[interaction_id] = fut
        slot.state = "waiting_user"
        self.publish(
            agent_id,
            {
                "type": "interaction_required",
                "interaction_id": interaction_id,
                "kind": kind,
                "payload": payload,
            },
        )
        try:
            result = await fut
            slot.state = "running"
            return result
        finally:
            slot.pending_interactions.pop(interaction_id, None)

    def resolve_interaction(
        self,
        agent_id: str,
        interaction_id: str,
        response: dict[str, Any],
    ) -> bool:
        """Resolve a live suspended interaction. Returns False if no live waiter exists."""
        slot = self._slots.get(agent_id)
        if slot is None:
            return False
        fut = slot.pending_interactions.get(interaction_id)
        if fut is None or fut.done():
            return False
        fut.set_result(response)
        return True

    def reset_for_tests(self) -> None:
        for aid in list(self._slots):
            self.stop(aid, clear_queue=True)
        self._slots.clear()


agent_hub = AgentRunHub()
