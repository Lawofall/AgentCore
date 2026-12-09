"""Single recover primitive for single-agent resume (ask_user).

User-driven resume routes through :func:`recover_turn`.
The sweeper-driven crash salvage (:func:`recover_expired_lease`) lives in
:mod:`agentcore.runtime.recover_lease` and is re-exported here for callers.
"""

from __future__ import annotations

from typing import Any, NamedTuple

from agentcore.core.logging import get_logger
from agentcore.core.types import ToolEffect
from agentcore.runtime.checkpoints import CheckpointDecision, CheckpointResponse
from agentcore.runtime.events import (
    EventSink,
    checkpoint_resolved,
)
from agentcore.runtime.recover_lease import recover_expired_lease
from agentcore.runtime.suspension import (
    AskUserSuspension,
    TurnSuspension,
)
from agentcore.runtime.turn.state import TurnState
from agentcore.tools.builtin.ask_user.schema import option_label

logger = get_logger(__name__)

__all__ = ["SettledSuspension", "recover_expired_lease", "recover_turn"]


class SettledSuspension(NamedTuple):
    """Outcome of recover/settle — tool result text (+ optional terminal reply).

    ``terminal_text`` is set only when settle returns a terminal ``INTERACT``
    effect (in-band closing without another round). First ask_user STOP
    feeds CONTINUE like timeout; a second consecutive STOP in the same turn
    upgrades to ``INTERACT``.
    """

    output: str
    terminal_text: str | None
    effect: ToolEffect = ToolEffect.CONTINUE


async def recover_turn(
    *,
    state: TurnState,
    sink: EventSink,
    delegate_tool: Any = None,
    execution_id: str = "",
    suspension: TurnSuspension | None = None,
    decision: CheckpointDecision | None = None,
    note: str = "",
    selected: list[str] | None = None,
) -> SettledSuspension:
    """Settle a resume decision for an ``ask_user`` suspension."""
    del state, delegate_tool, execution_id
    if suspension is None:
        raise ValueError("recover_turn requires suspension")
    if decision is None:
        raise ValueError("recover_turn resume requires decision")
    return await _settle_resume(
        suspension,
        decision=decision,
        note=note,
        selected=selected or [],
        sink=sink,
    )


async def _settle_resume(
    suspension: TurnSuspension,
    *,
    decision: CheckpointDecision,
    note: str,
    selected: list[str],
    sink: EventSink,
) -> SettledSuspension:
    """Kind-specific resume settle."""
    from agentcore.runtime.checkpoint_stop_streak import (
        compose_repeated_stop_closing,
        consecutive_checkpoint_stops,
        is_repeated_checkpoint_stop,
    )

    force_close = is_repeated_checkpoint_stop(
        suspension.journal_entries,
        decision,
        ignore_checkpoint_id=suspension.checkpoint_id,
    )
    prior_stops = (
        consecutive_checkpoint_stops(
            suspension.journal_entries,
            ignore_checkpoint_id=suspension.checkpoint_id,
        )
        if force_close
        else 0
    )

    def _after_settle(settled: SettledSuspension) -> SettledSuspension:
        if not force_close or settled.effect is not ToolEffect.CONTINUE:
            return settled
        closing = compose_repeated_stop_closing(note=note)
        logger.info(
            "checkpoint.repeated_stop_close",
            checkpoint_id=suspension.checkpoint_id,
            kind=getattr(suspension.kind, "value", suspension.kind),
            prior_stops=prior_stops,
        )
        return SettledSuspension(settled.output, closing, ToolEffect.INTERACT)

    if isinstance(suspension, AskUserSuspension):
        response = CheckpointResponse(
            decision=decision,
            note=note,
            selected=list(selected),
        )
        allowed = {option_label(o) for q in suspension.questions for o in q.get("options", [])}
        response.selected = [s for s in response.selected if s in allowed]
        sink.emit(
            checkpoint_resolved(
                checkpoint_id=suspension.checkpoint_id,
                decision=response.decision.value,
                note=response.note,
                selected=response.selected,
            )
        )
        from agentcore.tools.builtin.ask_user import ask_user_tool_result

        result = ask_user_tool_result(
            response,
            questions=list(suspension.questions or []),
        )
        terminal = result.final_text if result.effect is ToolEffect.INTERACT else None
        return _after_settle(SettledSuspension(result.output, terminal, result.effect))

    raise ValueError(f"unknown suspension kind: {suspension.kind!r}")
