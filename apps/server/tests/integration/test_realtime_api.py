"""Integration tests for the account-level realtime fan-out.

Verifies the wiring unit tests cannot: a real HTTP write through a *producer*
route resolves the DI publisher to the same process-wide hub the ``/v1/realtime``
route subscribes against, and the signal reaches the recipient's live connection
— and nobody else's. Auto-skips (via the shared ``client`` fixture) when no
PostgreSQL is reachable.

The producer used here is the collaboration desk (``folder_invite``), the
simplest non-IM event on the bus. The SSE transport itself (ready frame, event
serialization, heartbeat, unsubscribe-on-disconnect) is covered by
``tests/test_realtime_hub.py``: httpx's ASGITransport buffers the whole response
body, so it cannot consume an unbounded firehose stream — we attach to the hub
directly instead.
"""

import asyncio

import httpx

from agentcore.realtime.hub import default_event_hub
from tests.integration.conftest import register_and_login


async def _user_id(client: httpx.AsyncClient) -> str:
    r = await client.get("/v1/auth/me")
    assert r.status_code == 200, r.text
    return r.json()["id"]


async def _cloud_folder(client: httpx.AsyncClient, name: str) -> dict:
    r = await client.post("/v1/folders", json={"name": name, "mode": "cloud"})
    assert r.status_code == 201, r.text
    return r.json()


async def test_realtime_requires_auth(client):
    assert (await client.get("/v1/realtime")).status_code == 401


async def test_invite_fans_out_to_invitee(client, new_client):
    """An owner's desk invite reaches the invitee's live connection as folder_invite."""
    await register_and_login(client, "rt_owner")
    folder = await _cloud_folder(client, "实时邀请")

    async with new_client() as peer:
        peer_id = await register_and_login(peer, "rt_invitee")

        hub = default_event_hub()
        sub = hub.subscribe(peer_id)
        try:
            r = await client.post(
                f"/v1/folders/{folder['id']}/invites",
                json={"user_id": peer_id, "role": "editor"},
            )
            assert r.status_code == 201, r.text

            event = await asyncio.wait_for(sub.get(), timeout=5.0)
        finally:
            hub.unsubscribe(sub)

    assert event["type"] == "folder_invite"
    assert event["folder_id"] == folder["id"]
    assert event["folder_name"] == "实时邀请"


async def test_non_recipient_not_in_fanout(client, new_client):
    """A user not invited to the desk never receives the invite signal."""
    await register_and_login(client, "rt_owner_b")
    folder = await _cloud_folder(client, "旁听")

    async with new_client() as peer, new_client() as other:
        peer_id = await register_and_login(peer, "rt_invitee_b")
        other_id = await register_and_login(other, "rt_bystander")

        hub = default_event_hub()
        sub = hub.subscribe(other_id)
        try:
            r = await client.post(
                f"/v1/folders/{folder['id']}/invites",
                json={"user_id": peer_id, "role": "viewer"},
            )
            assert r.status_code == 201, r.text
            try:
                await asyncio.wait_for(sub.get(), timeout=1.0)
                raise AssertionError("bystander received a fan-out event")
            except TimeoutError:
                pass
        finally:
            hub.unsubscribe(sub)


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
