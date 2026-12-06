"""Resume recover path: settle checkpoint, rebuild window."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from agentcore.core.error_codes import ErrorCode
from agentcore.core.errors import AgentCoreError
from agentcore.core.logging import get_logger
from agentcore.core.types import ToolEffect
from agentcore.llm.provider.protocol import LLMMessage
from agentcore.runtime.checkpoints import CheckpointDecision
from agentcore.runtime.events import EventSink
from agentcore.runtime.pipeline.resume.settle import (
    append_resumed_tool_results,
    persist_resumed_tool_results,
    unclosed_tool_call_ids,
)
from agentcore.runtime.pipeline.resume.window import pre_pause_content, resumed_captain_window
from agentcore.runtime.recover import recover_turn
from agentcore.runtime.suspension import SuspensionSaver, TurnSuspension, captain_transcript
from agentcore.runtime.turn.state import TurnState

logger = get_logger(__name__)


class ResumeOpenToolCallsError(AgentCoreError):
    """Pause window still has unpaired tool calls after the answered card.

    New pauses cannot reach here (at most one ask_user; other tools already
    closed). Legacy parallel-ask journals must not re-freeze without a card.
    """

    code = ErrorCode.PIPELINE_ERROR

    def __init__(self) -> None:
        super().__init__("这一轮没法按你刚给的答复继续，请再发一条消息。")


@dataclass
class RecoveredResume:
    """Post-recover window ready for terminal finish, re-pause, or captain continuation."""

    messages: list[LLMMessage]
    pre_pause: str
    settled: Any


async def recover_and_rebuild_window(
    *,
    suspension: TurnSuspension,
    decision: CheckpointDecision,
    note: str,
    selected: list[str] | None,
    history: list[dict] | None,
    sink: EventSink,
    delegate_tool: Any,
    execution_id: str,
    captain_run_id: str,
    pre_pause_override: str | None = None,
    suspension_saver: SuspensionSaver | None = None,  # noqa: ARG001 — callers still pass it
) -> RecoveredResume:
    """Settle the paused frame and rebuild the CEO message window.

    ``pre_pause_override`` (from ``turn_paused.content``) replaces the transcript
    heuristic when the resume path rehydrated a pause snapshot; ``None`` keeps the
    legacy ``pre_pause_content(transcript)`` path for old frames.
    """
    # Rebuild the CEO window by FOLDING the turn journal (Phase 2 ④): the captain
    # transcript at pause is a projection of the §8.3 facts, not a stored blob —
    # window_from_journal(journal_entries) + the reloaded history reconstructs the
    # exact messages the CEO suspended on (the conformance golden gates this ==).
    transcript = resumed_captain_window(suspension, history)

    # Publish the pre-pause CEO transcript so a re-pause DURING the settle (a
    # second downstream checkpoint while resume_plan runs) captures the same
    # transcript the CEO is still suspended on — symmetric with the original pause.
    token = captain_transcript.set(transcript)
    try:
        # Single recover primitive: journal projection → seed WaveScheduler / settle.
        turn_state = TurnState.from_journal(
            suspension.journal_entries,
            display_journal=suspension.journal,
        )
        settled = await recover_turn(
            state=turn_state,
            sink=sink,
            delegate_tool=delegate_tool,
            execution_id=execution_id,
            suspension=suspension,
            decision=decision,
            note=note,
            selected=selected or [],
        )
        logger.info(
            "pipeline.resume_settled",
            checkpoint_id=suspension.checkpoint_id,
            decision=decision.value,
            kind=suspension.kind.value,
            effect=getattr(settled.effect, "value", settled.effect),
        )
    finally:
        captain_transcript.reset(token)

    # Rebuild the CEO transcript: the folded window (ending at the assistant
    # suspended call) + that call's settled tool result.
    messages = list(transcript)
    # Carry the CEO's pre-pause reply forward: the resumed loop below starts from a
    # blank content, so without this the persisted content (and the next turn's LLM
    # history) would lose everything written before the pause — parity with live.
    # ``turn_paused.content`` is authoritative when present (G4); else transcript heuristic.
    pre_pause = (
        pre_pause_override if pre_pause_override is not None else pre_pause_content(transcript)
    )
    # Re-entrant SUSPEND: a downstream checkpoint persisted a fresh frame while
    # resume_plan ran. Mirror the live engine — leave the original tool_call
    # PENDING (no result / no tool_use_end), skip continuity steer, outer pipeline
    # finishes PAUSED without another CEO round.
    if settled.effect is ToolEffect.SUSPEND:
        return RecoveredResume(messages=messages, pre_pause=pre_pause, settled=settled)

    append_resumed_tool_results(messages, suspension.tool_call_id, settled.output)
    # Pause skipped ToolCallFact (no phantom). Settlement produced a real result —
    # persist it (+ display tool_use_end) so a same-turn re-pause folds a closed pair.
    persist_resumed_tool_results(
        transcript,
        tool_call_id=suspension.tool_call_id,
        output=settled.output,
        run_id=captain_run_id,
        sink=sink,
        tool_name=getattr(suspension.kind, "value", "") or "",
    )

    leftover = unclosed_tool_call_ids(messages)
    if leftover:
        logger.error(
            "pipeline.resume_open_tool_calls",
            message_id=suspension.message_id,
            leftover=leftover,
        )
        raise ResumeOpenToolCallsError()

    # Continuity [系统提示] retired: pre_pause is already in history;
    # splice is reconcile_resume_closing / join_segments.

    return RecoveredResume(messages=messages, pre_pause=pre_pause, settled=settled)
