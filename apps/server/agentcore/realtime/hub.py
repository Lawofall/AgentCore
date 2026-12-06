"""In-process realtime pub/sub behind the account-level firehose.

Single-worker fan-out: a producer persists its own state, publishes a thin event
here, and the hub pushes it to every online connection of each recipient
(``GET /v1/realtime``). State is in-process — the same posture the rate limiter
and the approval registry already take; front with Redis / NATS pub-sub to scale
to multiple workers, behind the :class:`agentcore.realtime.events.EventPublisher`
seam.

A user may hold several live connections (desktop + phone): a publish fans the
event into every one. Each connection's queue is bounded — a connection too slow
to drain sheds its oldest undelivered events rather than growing without bound or
stalling the publisher. Every event type carried here is a **signal**, not the
payload: consumers re-read authoritative state over REST, so a shed event costs a
refresh, never data.

Each connection declares a ``device_id`` + ``platform``, keyed the same way
``fulfill/hub.py`` keys its fulfillers: at most one live subscription per
``(user_id, device_id)``, so a reconnect replaces its predecessor instead of
leaving a zombie. The platform is what makes the firehose answer a *per-surface*
question — 「is this user's **phone** reachable right now」 — which the AI
attention signal needs before it decides to fall back to a native push
(云对话多端同权 B2 §8.1). Clients that declare nothing still connect; they get an
anonymous device id and an unknown platform.
"""

import asyncio
import contextlib
from collections.abc import AsyncIterator, Sequence
from typing import Any
from uuid import uuid4

from agentcore.core.logging import get_logger
from agentcore.observability.drop_heartbeat import DropLogHeartbeat, DropPulse

logger = get_logger(__name__)

# A stalled connection's queue is capped here; once full, the oldest undelivered
# event is dropped to make room. Sized generously so only a genuinely stuck client
# sheds, while reconnect re-sync keeps a drop from losing anything.
_SUBSCRIBER_QUEUE_MAXSIZE = 1000


class Subscription:
    """One live firehose connection's event queue, registered in the hub.

    Drive it from the SSE route via :meth:`get` (or by async iteration); it ends
    when the hub delivers the ``None`` sentinel (:meth:`close`). On client
    disconnect the route unsubscribes it from the hub.

    ``device_id`` / ``platform`` are what the client declared at open. An
    undeclared connection gets a minted device id so the hub's per-device index
    stays total (and so two anonymous clients never evict each other).
    """

    def __init__(
        self,
        user_id: str,
        *,
        device_id: str | None = None,
        platform: str | None = None,
    ) -> None:
        self.user_id = user_id
        self.device_id = (device_id or "").strip() or f"anon-{uuid4().hex}"
        self.platform = (platform or "").strip().lower() or None
        self._drop_log = DropLogHeartbeat()
        self._queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue(
            maxsize=_SUBSCRIBER_QUEUE_MAXSIZE
        )

    def _offer(self, event: dict[str, Any]) -> bool:
        """Enqueue ``event`` for this connection; drop the oldest when full.

        Returns ``False`` when an undelivered event had to be shed to make room
        (best-effort delivery), so the hub can log the backpressure. A stalled
        consumer must never block the publisher or its peers.
        """
        try:
            self._queue.put_nowait(event)
            return True
        except asyncio.QueueFull:
            with contextlib.suppress(asyncio.QueueEmpty):
                self._queue.get_nowait()
            with contextlib.suppress(asyncio.QueueFull):
                self._queue.put_nowait(event)
            return False

    def _log_backpressure_drop(self, pulse: DropPulse) -> None:
        logger.warning(
            "firehose.backpressure_drop",
            user=self.user_id,
            type=pulse.event_type,
            dropped_delta=pulse.dropped_delta,
            dropped_total=pulse.dropped_total,
        )

    def _flush_backpressure_drop(self) -> None:
        pulse = self._drop_log.flush()
        if pulse is not None:
            self._log_backpressure_drop(pulse)

    def close(self) -> None:
        """Signal end-of-stream to the consumer (drains backlog, then sentinel)."""
        self._flush_backpressure_drop()
        while True:
            try:
                self._queue.get_nowait()
            except asyncio.QueueEmpty:
                break
        self._queue.put_nowait(None)

    async def get(self) -> dict[str, Any] | None:
        """Await the next event, or ``None`` once the stream is closed."""
        return await self._queue.get()

    async def __aiter__(self) -> AsyncIterator[dict[str, Any]]:
        while True:
            event = await self._queue.get()
            if event is None:
                return
            yield event


class EventHub:
    """Process-wide in-memory pub/sub fanning account events to live firehoses."""

    def __init__(self) -> None:
        # user_id → that user's live connections (a set: multi-device subscribe /
        # unsubscribe is O(1) and idempotent).
        self._subscribers: dict[str, set[Subscription]] = {}
        # (user_id, device_id) → subscription (at most one live stream per device).
        self._by_device: dict[tuple[str, str], Subscription] = {}

    def subscribe(
        self,
        user_id: str,
        *,
        device_id: str | None = None,
        platform: str | None = None,
    ) -> Subscription:
        """Register a new firehose connection for ``user_id``.

        Re-subscribing the same ``device_id`` closes the previous connection first
        (``fulfill/hub.py`` parity): a device that reconnected is one device, and a
        stale stream would otherwise keep reporting that surface as reachable.
        """
        sub = Subscription(user_id, device_id=device_id, platform=platform)
        key = (user_id, sub.device_id)
        existing = self._by_device.get(key)
        if existing is not None:
            self.unsubscribe(existing)
            # Wake the superseded stream so its route tears the response down;
            # a plain unsubscribe would leave it parked on an orphaned queue.
            existing.close()
        self._subscribers.setdefault(user_id, set()).add(sub)
        self._by_device[key] = sub
        logger.debug(
            "firehose.subscribe",
            user=user_id,
            device=sub.device_id,
            platform=sub.platform,
            conns=len(self._subscribers[user_id]),
        )
        return sub

    def unsubscribe(self, sub: Subscription) -> None:
        """Remove a connection (on disconnect); drop the user entry when empty."""
        sub._flush_backpressure_drop()
        key = (sub.user_id, sub.device_id)
        # Guard against a reconnect's teardown evicting its own replacement.
        if self._by_device.get(key) is sub:
            self._by_device.pop(key, None)
        conns = self._subscribers.get(sub.user_id)
        if conns is None:
            return
        conns.discard(sub)
        if not conns:
            self._subscribers.pop(sub.user_id, None)
        logger.debug("firehose.unsubscribe", user=sub.user_id, device=sub.device_id)

    def connection_count(self, user_id: str) -> int:
        """How many live firehose connections ``user_id`` currently holds."""
        return len(self._subscribers.get(user_id, ()))

    def is_online(self, user_id: str) -> bool:
        """True when ``user_id`` holds ≥1 live ``/v1/realtime`` subscription."""
        return self.connection_count(user_id) > 0

    def online_platforms(self, user_id: str) -> frozenset[str]:
        """Raw ``X-Client-Platform`` values behind this user's live connections.

        Surface classification stays with the caller (``resolve_channel_profile``
        is the repo's single map) so this hub owns reachability, not taxonomy.
        Undeclared connections contribute nothing — a client that did not say what
        it is cannot be counted as any particular surface being reachable.
        """
        return frozenset(
            sub.platform
            for sub in self._subscribers.get(user_id, ())
            if sub.platform is not None
        )

    def online_user_ids(self) -> frozenset[str]:
        """User ids with ≥1 live firehose connection (admin roster read model)."""
        return frozenset(self._subscribers)

    def online_user_count(self) -> int:
        """Distinct users currently online (same semantics as :meth:`online_user_ids`)."""
        return len(self._subscribers)

    async def publish(self, user_ids: Sequence[str], event: dict[str, Any]) -> None:
        """Fan ``event`` out to every live connection of each user (best-effort).

        Synchronous in effect (no ``await`` points) so the subscriber map cannot
        change mid-fan-out; duplicate ``user_ids`` deliver once per connection.
        Declared ``async`` to satisfy the ``EventPublisher`` seam.
        """
        for user_id in set(user_ids):
            for sub in tuple(self._subscribers.get(user_id, ())):
                if not sub._offer(event):
                    event_type = event.get("type")
                    pulse = sub._drop_log.note(
                        event_type if isinstance(event_type, str) else None
                    )
                    if pulse is not None:
                        sub._log_backpressure_drop(pulse)


class HubEventPublisher:
    """``EventPublisher`` backed by the in-process :class:`EventHub`.

    Wired into producers (folder desk, AI attention, quota chrome) so a persisted
    change fans out to recipients' firehoses. Swappable for a Redis / NATS
    publisher behind the same ``publish`` seam when scaling past one worker.
    """

    def __init__(self, hub: EventHub) -> None:
        self._hub = hub

    async def publish(self, user_ids: Sequence[str], event: dict[str, Any]) -> None:
        await self._hub.publish(user_ids, event)


_hub = EventHub()


def default_event_hub() -> EventHub:
    """The process-wide event hub (shared by publishers + the firehose route)."""
    return _hub
