"""Unit tests for the account-level realtime hub + firehose.

Covers the in-process pub/sub that delivers account signals (``ai_attention``,
``folder_invite``, ``memory_updated``) to a user's online surfaces: per-user
fan-out, multi-device delivery, no cross-user leak, unsubscribe cleanup,
bounded-queue backpressure (drop oldest), the ``HubEventPublisher`` seam, and the
SSE generator's ready / heartbeat / teardown behaviour. No DB, no HTTP — plain
async tests (asyncio_mode=auto).
"""

import asyncio

import agentcore.realtime.hub as hub_mod
import agentcore.observability.drop_heartbeat as drop_hb
from agentcore.api.routes.realtime import _firehose, _format_event
from agentcore.realtime.hub import (
    _SUBSCRIBER_QUEUE_MAXSIZE,
    EventHub,
    HubEventPublisher,
    Subscription,
    default_event_hub,
)
from tests.conftest import LogSpy


async def test_publish_delivers_to_subscriber():
    hub = EventHub()
    sub = hub.subscribe("u1")
    await hub.publish(["u1"], {"type": "folder_invite", "folder_id": "f1"})
    event = await sub.get()
    assert event == {"type": "folder_invite", "folder_id": "f1"}


async def test_publish_fans_out_to_all_user_connections():
    """A user on two devices: every connection receives the event."""
    hub = EventHub()
    sub_a = hub.subscribe("u1")
    sub_b = hub.subscribe("u1")
    assert hub.connection_count("u1") == 2

    await hub.publish(["u1"], {"type": "ai_attention"})

    assert (await sub_a.get())["type"] == "ai_attention"
    assert (await sub_b.get())["type"] == "ai_attention"


async def test_publish_does_not_leak_across_users():
    hub = EventHub()
    sub_a = hub.subscribe("u1")
    sub_b = hub.subscribe("u2")

    await hub.publish(["u1"], {"type": "secret"})

    assert (await sub_a.get())["type"] == "secret"
    # u2 must not see u1's event.
    try:
        await asyncio.wait_for(sub_b.get(), timeout=0.05)
        raise AssertionError("u2 should not receive u1's event")
    except TimeoutError:
        pass


async def test_publish_dedups_repeated_user_ids():
    """Duplicate ids in one publish deliver exactly once per connection."""
    hub = EventHub()
    sub = hub.subscribe("u1")

    await hub.publish(["u1", "u1", "u1"], {"type": "once"})

    assert (await sub.get())["type"] == "once"
    try:
        await asyncio.wait_for(sub.get(), timeout=0.05)
        raise AssertionError("event should have been delivered only once")
    except TimeoutError:
        pass


async def test_unsubscribe_stops_delivery_and_cleans_up():
    hub = EventHub()
    sub = hub.subscribe("u1")
    assert hub.connection_count("u1") == 1

    hub.unsubscribe(sub)
    assert hub.connection_count("u1") == 0

    # No connection left → publish is a no-op (and must not raise).
    await hub.publish(["u1"], {"type": "ai_attention"})


async def test_unsubscribe_keeps_other_connections():
    hub = EventHub()
    sub_a = hub.subscribe("u1")
    sub_b = hub.subscribe("u1")

    hub.unsubscribe(sub_a)
    assert hub.connection_count("u1") == 1

    await hub.publish(["u1"], {"type": "still-here"})
    assert (await sub_b.get())["type"] == "still-here"


async def test_unsubscribe_is_idempotent():
    hub = EventHub()
    sub = hub.subscribe("u1")
    hub.unsubscribe(sub)
    hub.unsubscribe(sub)  # must not raise
    assert hub.connection_count("u1") == 0


async def test_backpressure_drops_oldest_when_full():
    """A stalled connection sheds its oldest undelivered events, never blocks."""
    hub = EventHub()
    sub = hub.subscribe("u1")

    total = _SUBSCRIBER_QUEUE_MAXSIZE + 1
    for i in range(total):
        await hub.publish(["u1"], {"type": "m", "i": i})

    # Queue holds the most recent maxsize events; index 0 was dropped.
    drained = [await sub.get() for _ in range(_SUBSCRIBER_QUEUE_MAXSIZE)]
    assert drained[0] == {"type": "m", "i": 1}
    assert drained[-1] == {"type": "m", "i": total - 1}


async def test_backpressure_drop_logs_are_o1(monkeypatch):
    """N shed frames must not write N jsonl lines: first drop + end flush."""
    spy = LogSpy()
    monkeypatch.setattr(hub_mod, "logger", spy)
    monkeypatch.setattr(drop_hb, "_now", lambda: 0.0)

    hub = EventHub()
    sub = hub.subscribe("u1")
    extra = 200
    for i in range(_SUBSCRIBER_QUEUE_MAXSIZE + extra):
        await hub.publish(["u1"], {"type": "m", "i": i})

    drops = [kw for name, kw in spy.events if name == "firehose.backpressure_drop"]
    assert len(drops) == 1
    assert drops[0]["dropped_delta"] == 1
    assert drops[0]["dropped_total"] == 1
    assert drops[0]["type"] == "m"
    assert drops[0]["user"] == "u1"

    hub.unsubscribe(sub)
    drops = [kw for name, kw in spy.events if name == "firehose.backpressure_drop"]
    assert len(drops) == 2
    assert drops[1]["dropped_delta"] == extra - 1
    assert drops[1]["dropped_total"] == extra
    assert sum(d["dropped_delta"] for d in drops) == extra


async def test_close_flushes_remaining_backpressure_drops(monkeypatch):
    """Connection close (no prior unsubscribe) still flushes the drop remainder."""
    spy = LogSpy()
    monkeypatch.setattr(hub_mod, "logger", spy)
    monkeypatch.setattr(drop_hb, "_now", lambda: 0.0)

    hub = EventHub()
    sub = hub.subscribe("u1")
    extra = 50
    for i in range(_SUBSCRIBER_QUEUE_MAXSIZE + extra):
        await hub.publish(["u1"], {"type": "m", "i": i})

    spy.events.clear()
    sub.close()
    drops = [kw for name, kw in spy.events if name == "firehose.backpressure_drop"]
    assert len(drops) == 1
    assert drops[0]["dropped_delta"] == extra - 1
    assert drops[0]["dropped_total"] == extra


async def test_subscription_offer_reports_drop():
    sub = Subscription("u1")
    for i in range(_SUBSCRIBER_QUEUE_MAXSIZE):
        assert sub._offer({"i": i}) is True
    # The next offer overflows and must report the drop.
    assert sub._offer({"i": _SUBSCRIBER_QUEUE_MAXSIZE}) is False


async def test_close_ends_async_iteration():
    sub = Subscription("u1")
    await sub._queue.put({"type": "a"})
    sub.close()

    seen = [event async for event in sub]
    # close() drains the backlog before the sentinel, so iteration ends cleanly.
    assert seen == []


async def test_hub_publisher_delegates_to_hub():
    hub = EventHub()
    sub = hub.subscribe("u1")
    publisher = HubEventPublisher(hub)

    await publisher.publish(["u1"], {"type": "folder_invite", "folder_id": "f1"})

    assert (await sub.get()) == {"type": "folder_invite", "folder_id": "f1"}


async def test_default_event_hub_is_singleton():
    assert default_event_hub() is default_event_hub()


async def test_online_read_model():
    """Admin roster: online = ≥1 live subscription (reachability, not DB status)."""
    hub = EventHub()
    assert hub.online_user_count() == 0
    assert hub.online_user_ids() == frozenset()
    assert hub.is_online("u1") is False

    sub_a = hub.subscribe("u1")
    sub_b = hub.subscribe("u1")  # multi-device still counts as one online user
    hub.subscribe("u2")
    assert hub.is_online("u1") is True
    assert hub.is_online("u2") is True
    assert hub.is_online("u3") is False
    assert hub.online_user_count() == 2
    assert hub.online_user_ids() == frozenset({"u1", "u2"})

    hub.unsubscribe(sub_a)
    assert hub.is_online("u1") is True  # still one connection
    hub.unsubscribe(sub_b)
    assert hub.is_online("u1") is False
    assert hub.online_user_count() == 1
    assert hub.online_user_ids() == frozenset({"u2"})


# --- device identity + per-surface reachability (云对话多端同权 B2 L1) ---


async def test_anonymous_connections_do_not_evict_each_other():
    """Undeclared clients keep the pre-existing multi-connection behaviour."""
    hub = EventHub()
    sub_a = hub.subscribe("u1")
    sub_b = hub.subscribe("u1")

    assert sub_a.device_id != sub_b.device_id
    assert hub.connection_count("u1") == 2
    await hub.publish(["u1"], {"type": "ai_attention"})
    assert (await sub_a.get())["type"] == "ai_attention"
    assert (await sub_b.get())["type"] == "ai_attention"


async def test_same_device_reconnect_replaces_previous_stream():
    """One live stream per (user, device) — a reconnect must not leave a zombie."""
    hub = EventHub()
    old = hub.subscribe("u1", device_id="dev-1", platform="android")
    new = hub.subscribe("u1", device_id="dev-1", platform="android")

    assert hub.connection_count("u1") == 1
    # The superseded stream is closed so its route tears the response down.
    assert await old.get() is None

    await hub.publish(["u1"], {"type": "ai_attention"})
    assert (await new.get())["type"] == "ai_attention"


async def test_superseded_stream_teardown_keeps_its_replacement():
    """The evicted connection's own unsubscribe must not drop the new one."""
    hub = EventHub()
    old = hub.subscribe("u1", device_id="dev-1")
    new = hub.subscribe("u1", device_id="dev-1")

    hub.unsubscribe(old)  # late teardown of the superseded stream

    assert hub.connection_count("u1") == 1
    await hub.publish(["u1"], {"type": "ai_attention"})
    assert (await new.get())["type"] == "ai_attention"


async def test_online_platforms_reports_declared_surfaces():
    hub = EventHub()
    assert hub.online_platforms("u1") == frozenset()

    hub.subscribe("u1", device_id="d1", platform="desktop")
    hub.subscribe("u1", device_id="d2", platform="Android")  # normalized
    hub.subscribe("u1", device_id="d3")  # undeclared contributes nothing
    hub.subscribe("u2", device_id="d4", platform="ios")

    assert hub.online_platforms("u1") == frozenset({"desktop", "android"})
    assert hub.online_platforms("u2") == frozenset({"ios"})


async def test_online_platforms_clears_on_unsubscribe():
    hub = EventHub()
    sub = hub.subscribe("u1", device_id="d1", platform="android")
    assert hub.online_platforms("u1") == frozenset({"android"})

    hub.unsubscribe(sub)
    assert hub.online_platforms("u1") == frozenset()


# --- SSE firehose generator (route helper) ---


def test_format_event_is_named_sse_frame():
    frame = _format_event({"type": "folder_invite", "folder_id": "f1"})
    assert frame.startswith("event: folder_invite\n")
    assert '"folder_id": "f1"' in frame
    assert frame.endswith("\n\n")


def test_format_event_defaults_type():
    assert _format_event({"foo": "bar"}).startswith("event: message\n")


async def test_firehose_streams_ready_then_event_and_unsubscribes():
    hub = EventHub()
    sub = hub.subscribe("u1")
    gen = _firehose(sub, hub)

    first = await gen.__anext__()
    assert first.startswith("event: ready\n")

    await hub.publish(["u1"], {"type": "folder_invite", "folder_id": "f1"})
    second = await gen.__anext__()
    assert second.startswith("event: folder_invite\n")
    assert '"folder_id": "f1"' in second

    # Client disconnect → generator close → unsubscribe runs in finally.
    await gen.aclose()
    assert hub.connection_count("u1") == 0


async def test_firehose_stops_on_sentinel():
    hub = EventHub()
    sub = hub.subscribe("u1")
    gen = _firehose(sub, hub)

    assert (await gen.__anext__()).startswith("event: ready\n")

    sub.close()  # hub-initiated close delivers the None sentinel
    try:
        await gen.__anext__()
        raise AssertionError("generator should have stopped on the sentinel")
    except StopAsyncIteration:
        pass
    assert hub.connection_count("u1") == 0
