"""Integration tests for the account-level realtime fan-out.

Verifies the wiring unit tests cannot: ``/v1/realtime`` authenticates and the
process-wide hub it subscribes against also answers the admin online count.
Auto-skips (via the shared ``client`` fixture) when no PostgreSQL is reachable.

The SSE transport itself (ready frame, event serialization, heartbeat,
unsubscribe-on-disconnect) is covered by ``tests/test_realtime_hub.py``:
httpx's ASGITransport buffers the whole response body, so it cannot consume an
unbounded firehose stream — we attach to the hub directly instead.
"""

import httpx

from agentcore.realtime.hub import default_event_hub
from tests.integration.conftest import register_and_login


async def _user_id(client: httpx.AsyncClient) -> str:
    r = await client.get("/v1/auth/me")
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def test_realtime_requires_auth(client):
    assert (await client.get("/v1/realtime")).status_code == 401


async def test_realtime_counts_as_online(client):
    """Admin roster online count is the hub's live-subscription model."""
    await register_and_login(client, "rt_online")
    hub = default_event_hub()
    sub = hub.subscribe(await _user_id(client))
    try:
        assert hub.is_online(sub.user_id) is True
        assert hub.online_user_count() >= 1
    finally:
        hub.unsubscribe(sub)
    assert hub.is_online(sub.user_id) is False
