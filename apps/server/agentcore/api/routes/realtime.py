"""每用户实时 firehose: one long-lived SSE stream per signed-in user.

Server→client only — anything a user asks for still travels over REST. This
stream is where "something happened to your account" signals arrive while the
client is elsewhere in the app:

- ``ai_attention`` — a conversation's AI stopped and is waiting on this user.
  Signal only (``state`` + ids + a short kind), no card content; the card body
  still comes from the conversation stream / REST.
- ``ai_turn_activity`` — a cloud turn started / settled (thin ``{ running }``).
- ``folder_invite`` / ``folder_changed`` — collaboration-desk nudges; the client
  re-pulls the desk.
- ``memory_updated`` — user-rule quota stalled or billing skipped (``kind=quota``).

**Boundary**: only signals ride here. AI content deltas (``content_delta`` and
friends) are forbidden — this is one account-level connection and every online
surface receives a copy, so payloads stay small and every consumer re-reads the
authoritative document itself.

Clients may declare ``device_id`` + ``platform`` at open. Both are optional, but
declaring them is what lets the server answer「is this user's **phone** reachable」
before it falls back to a native push. ``platform`` is a query param as well as a
header because an ``EventSource``-based client cannot set headers.

Auth is the access-token cookie, like every route. SSE cannot refresh a token
mid-stream, so on a 401 the client reconnects after a refresh (认证与会话 §六).
Nothing here is durable: a dropped frame is recovered by the consumer re-reading
state, so the stream is best-effort.
"""

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.responses import StreamingResponse

from agentcore.api.dependencies import AuthUser, get_db
from agentcore.api.sse import release_request_db_before_sse
from agentcore.core.logging import get_logger
from agentcore.realtime.hub import EventHub, Subscription, default_event_hub

logger = get_logger(__name__)

router = APIRouter(prefix="/realtime", tags=["realtime"])

# Idle gap after which a heartbeat comment is sent, to keep the connection (and
# any proxy in front of it) warm and to surface a dead peer as a write failure.
_HEARTBEAT_SECONDS = 25.0


def _format_event(event: dict) -> str:
    """Serialize a hub event dict as one ``text/event-stream`` frame."""
    event_type = str(event.get("type", "message"))
    data = json.dumps(event, ensure_ascii=False)
    return f"event: {event_type}\ndata: {data}\n\n"


async def _firehose(sub: Subscription, hub: EventHub) -> AsyncIterator[str]:
    """Yield SSE frames for ``sub`` until the client disconnects.

    A persistent ``get`` task is reused across heartbeat windows (never cancelled
    on a mere timeout) so a heartbeat can never race an event off the queue; it is
    only cancelled on teardown, when the connection is closing anyway.
    """
    # Open with a ``ready`` frame so the client confirms the stream is live before
    # any event arrives (and headers flush through a buffering proxy).
    # ``ready`` must be inside the ``try`` so client disconnect / ``aclose`` still
    # runs unsubscribe (GeneratorExit at a pre-try yield skips ``finally``).
    get_task: asyncio.Task[dict | None] | None = None
    try:
        yield _format_event({"type": "ready"})
        while True:
            if get_task is None:
                get_task = asyncio.ensure_future(sub.get())
            done, _ = await asyncio.wait({get_task}, timeout=_HEARTBEAT_SECONDS)
            if not done:
                yield ": keep-alive\n\n"  # SSE comment, ignored by EventSource
                continue
            event = get_task.result()
            get_task = None
            if event is None:  # hub closed this subscription
                return
            yield _format_event(event)
    finally:
        if get_task is not None:
            get_task.cancel()
        hub.unsubscribe(sub)


@router.get("")
async def realtime_firehose(
    user: AuthUser,
    session: AsyncSession = Depends(get_db),
    device_id: Annotated[str, Query(max_length=128)] = "",
    platform: Annotated[str, Query(max_length=32)] = "",
    x_client_platform: Annotated[str | None, Header(alias="X-Client-Platform")] = None,
) -> StreamingResponse:
    """Open this user's realtime firehose (server→client SSE).

    Optional ``device_id`` makes reconnects replace their own previous stream
    rather than pile up; optional ``platform`` (query param, falling back to
    ``X-Client-Platform``) tells the AI attention signal which surfaces are
    reachable. Neither is required.

    Auth resolves the user via a request-scoped DB session; that session is
    returned before the long-lived stream opens so each open client does not pin
    a primary-pool connection until the app closes.
    """
    # AuthUser already used the session; release before the indefinite SSE.
    await release_request_db_before_sse(session)

    hub = default_event_hub()
    sub = hub.subscribe(
        user.user_id,
        device_id=device_id,
        platform=platform or x_client_platform,
    )

    return StreamingResponse(
        _firehose(sub, hub),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
