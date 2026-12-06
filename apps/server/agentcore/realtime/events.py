"""Account-level realtime event publishing seam.

Anything that happens to a user outside their current request — a cloud turn
finishing, an approval waiting, a folder invite, a quota change — is persisted by
its owner, then handed here to fan out to that user's live ``/v1/realtime``
connections.

The publisher is a Protocol so every producer stays unit-testable (a no-op fake)
and the transport can change without touching business logic: an in-process hub
now, Redis / NATS if the API ever runs more than one worker.
"""

from collections.abc import Sequence
from typing import Any, Protocol


class EventPublisher(Protocol):
    """Fan a realtime event out to the given users' live connections."""

    async def publish(self, user_ids: Sequence[str], event: dict[str, Any]) -> None:
        """Best-effort deliver ``event`` to every connected session of each user."""
        ...


class NullEventPublisher:
    """No-op publisher — used in unit tests and when realtime is not wired."""

    async def publish(self, user_ids: Sequence[str], event: dict[str, Any]) -> None:
        return None
