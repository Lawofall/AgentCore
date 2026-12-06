"""Account-level realtime: one SSE firehose per user, plus its in-process hub.

Owns the transport that every "something happened to your account while you were
elsewhere" signal rides on — no chat or social semantics here. Producers publish
thin events (``ai_attention``, ``ai_turn_activity``, ``folder_invite``,
``folder_changed``, ``memory_updated``); consumers re-read authoritative state
over REST.
"""

from agentcore.realtime.events import EventPublisher, NullEventPublisher
from agentcore.realtime.hub import (
    EventHub,
    HubEventPublisher,
    Subscription,
    default_event_hub,
)

__all__ = [
    "EventHub",
    "EventPublisher",
    "HubEventPublisher",
    "NullEventPublisher",
    "Subscription",
    "default_event_hub",
]
