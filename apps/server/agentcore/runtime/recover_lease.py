"""Expired-lease salvage for crashed single-agent turns.

When an expired :class:`~agentcore.db.models.runs.TurnLeaseRow` reaches this
entry, orphan any pending hot interactions and close the turn honestly as
``interrupted``.
"""

from __future__ import annotations

import contextlib
from typing import TYPE_CHECKING

from agentcore.core.logging import get_logger

if TYPE_CHECKING:
    from agentcore.db.models.runs import TurnLeaseRow
    from agentcore.runtime.turn.state import TurnState

logger = get_logger(__name__)


async def recover_expired_lease(lease: TurnLeaseRow, state: TurnState) -> None:
    """Orphan hot pending interactions and salvage an expired-lease turn."""
    del state
    from agentcore.runtime.interaction_orphan import orphan_turn_before_recover
    from agentcore.runtime.leases.service import orphan_turn_lease, release_turn_lease
    from agentcore.runtime.leases.sweeper import salvage_interrupted_turn
    from agentcore.runtime.turn.interrupt import TurnInterruptReason

    message_id = lease.message_id
    conversation_id = lease.conversation_id
    meta = getattr(lease, "meta", None)
    meta_dict = dict(meta) if isinstance(meta, dict) else {}
    trace_id = getattr(lease, "trace_id", None)
    if trace_id is None:
        trace_id = meta_dict.get("trace_id")
    trace_str = trace_id if isinstance(trace_id, str) else None

    should_release = False
    try:
        await orphan_turn_before_recover(
            turn_id=message_id,
            conversation_id=conversation_id,
            trace_id=trace_str,
        )
        should_release = await salvage_interrupted_turn(
            message_id=message_id,
            conversation_id=conversation_id,
            trace_id=trace_str,
            reason=TurnInterruptReason.LEASE_EXPIRED.value,
        )
    except Exception as e:  # noqa: BLE001
        logger.error(
            "recover.lease_failed",
            message_id=message_id,
            error=str(e),
            exc_info=True,
        )
    finally:
        if should_release:
            await release_turn_lease(message_id)
            from agentcore.runtime.turn.durable import note_conversation_slot_free

            note_conversation_slot_free(conversation_id)
        else:
            with contextlib.suppress(Exception):
                await orphan_turn_lease(message_id)
