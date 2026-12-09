"""Forced finalization when governance trips or rounds exhaust."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from agentcore.config import settings
from agentcore.core.logging import get_logger
from agentcore.llm.model_selection import SelectedCall, build_selected_request
from agentcore.llm.profiles import ProfileParams
from agentcore.llm.provider.openai_compatible import OpenAICompatibleProvider
from agentcore.llm.provider.protocol import LLMMessage, TokenUsage, ToolCall
from agentcore.tools.registry import ToolRegistry

from .governance import (
    finalize_allows_persist,
    finalize_tool_allowlist,
    resolve_openai_tool_defs,
)
from .segments import join_segments
from .stream import stream_llm_round

logger = get_logger(__name__)


class FinalizeWallTimeoutError(TimeoutError):
    """Absolute wall clock expired while streaming a force-finalize LLM round."""


@dataclass(frozen=True)
class FinalizeRoundResult:
    """Outcome of one forced-finalize LLM round."""

    kind: Literal["answer", "coordination_tools", "empty"]
    content: str
    reasoning: str
    usage: TokenUsage | None
    tool_calls: list[ToolCall] | None = None


def _inject_finalize_instructions(
    messages: list[LLMMessage],
    *,
    run_id: str,
    prior_deliverable: str = "",
    persist: bool = False,
    outstanding_tool_failures: list | None = None,
    ceiling_reason: str = "",
) -> None:
    """Retired: tool table / ``tool_choice`` is the finalize contract.

    Continuity lives in history + ``join_segments``; ceiling honesty is the
    verdict downgrade. No user-role ``[系统提示]``.
    """
    del messages, run_id, prior_deliverable, persist, outstanding_tool_failures
    del ceiling_reason


async def run_finalize_round(
    *,
    messages: list[LLMMessage],
    llm: OpenAICompatibleProvider,
    profile: ProfileParams,
    active_model: str,
    tools: ToolRegistry,
    allowed_tool_names: list[str] | None,
    disabled_tools: set[str],
    emit_content: Callable[[str], None],
    emit_reasoning: Callable[[str], None],
    run_id: str = "",
    hard_tool_free: bool = False,
    inject_instruction: bool = True,
    on_reset: Callable[[str], None] | None = None,
    prior_deliverable: str = "",
    outstanding_tool_failures: list | None = None,
    files_expected: bool = False,
    expects_landing: bool = False,
    ceiling_reason: str = "",
    workspace_channel_dead: bool = False,
) -> FinalizeRoundResult:
    """One finalize LLM round: opening ``tools[]`` stay on the wire.

    Execute allowlist is coordination (+ persist when files). ``hard_tool_free``
    sets ``tool_choice=none`` and does not omit the table.
    """
    persist = finalize_allows_persist(
        tools,
        allowed_tool_names,
        files_expected=files_expected,
        expects_landing=expects_landing,
        workspace_channel_dead=workspace_channel_dead,
    )
    if inject_instruction:
        _inject_finalize_instructions(
            messages,
            run_id=run_id,
            prior_deliverable=prior_deliverable,
            persist=persist,
            outstanding_tool_failures=outstanding_tool_failures,
            ceiling_reason=ceiling_reason,
        )

    tool_defs = resolve_openai_tool_defs(tools, allowed_tool_names, disabled_tools)
    tool_choice = "none" if hard_tool_free or not tool_defs else "auto"

    request = build_selected_request(
        SelectedCall(model=active_model, profile=profile),
        messages,
        tools=tool_defs,
        tool_choice=tool_choice,
    )
    wall_s = float(settings.engine_force_finalize_wall_seconds or 0.0)
    try:
        async with asyncio.timeout(wall_s if wall_s > 0 else None):
            streamed = await stream_llm_round(
                llm, request, emit_content, emit_reasoning, on_reset=on_reset
            )
    except TimeoutError as e:
        # Absolute wall (not idle): salvage via caller's except → prior deliverable.
        logger.warning(
            "engine.force_finalize_wall_timeout",
            run_id=run_id,
            wall_s=wall_s,
            hard_tool_free=hard_tool_free,
        )
        raise FinalizeWallTimeoutError(
            f"force_finalize wall clock exceeded ({wall_s}s)"
        ) from e
    content = streamed.content
    reasoning = streamed.reasoning
    tool_calls = streamed.tool_calls
    usage = streamed.usage

    if hard_tool_free and tool_calls:
        tool_calls = None

    if tool_calls:
        allow = finalize_tool_allowlist(persist=persist)
        allowed = [tc for tc in tool_calls if tc.function.name in allow]
        if allowed:
            return FinalizeRoundResult(
                kind="coordination_tools",
                content=content,
                reasoning=reasoning,
                usage=usage,
                tool_calls=allowed,
            )
        if content.strip():
            return FinalizeRoundResult(
                kind="answer",
                content=content,
                reasoning=reasoning,
                usage=usage,
            )
        return FinalizeRoundResult(
            kind="empty",
            content=content,
            reasoning=reasoning,
            usage=usage,
        )
    if content.strip():
        return FinalizeRoundResult(
            kind="answer",
            content=content,
            reasoning=reasoning,
            usage=usage,
        )
    return FinalizeRoundResult(
        kind="empty",
        content=content,
        reasoning=reasoning,
        usage=usage,
    )


async def force_finalize(
    *,
    messages: list[LLMMessage],
    llm: OpenAICompatibleProvider,
    profile: ProfileParams,
    active_model: str,
    tools: ToolRegistry,
    allowed_tool_names: list[str] | None,
    disabled_tools: set[str],
    emit_content: Callable[[str], None],
    emit_reasoning: Callable[[str], None],
    final_content: str,
    final_reasoning: str,
    total_usage: TokenUsage,
    rounds: int,
    reason: str,
    run_id: str = "",
    on_reset: Callable[[str], None] | None = None,
    outstanding_tool_failures: list | None = None,
    files_expected: bool = False,
    expects_landing: bool = False,
    workspace_channel_dead: bool = False,
) -> tuple[str, str, TokenUsage, int, FinalizeRoundResult | None]:
    """Attempt a coordination-tool finalize round, then fall back to tool-free.

    Returns ``(content, reasoning, usage, rounds, coordination_result)``.
    When ``coordination_result.kind == "coordination_tools"``, the caller must execute
    those tools and continue the loop instead of ending the turn.

    Empty inventory (零正文 ∧ 零落盘 ∧ 无合格 brief ∧ 无工具结果) skips meaningless
    LLM salvage — wall-clock semantics stay absolute; callers hard-fail the empty
    product. Non-empty tool results count as salvage inventory (one soft/hard round).
    """
    from agentcore.runtime.engine.tool_exec_args import TOOL_FAILED_MARKER

    # A failed tool's body is an error string, not material to synthesise from — it must
    # not count as inventory, or every all-tools-failed turn burns a soft + hard round
    # on a transcript that has nothing to say.
    has_tool_inventory = any(
        getattr(m, "role", None) == "tool"
        and bool(getattr(m, "content", ""))
        and TOOL_FAILED_MARKER not in (m.content or "")
        for m in messages
    )
    if not (final_content or "").strip() and not has_tool_inventory:
        logger.info(
            "engine.force_finalize_skipped_empty",
            reason=reason,
            run_id=run_id,
        )
        body = (final_content or "").strip()
        if not body:
            from agentcore.runtime.turn.interrupt import empty_close_user_visible

            body = empty_close_user_visible(reason)
            if body:
                emit_content(body)
        return body, final_reasoning, total_usage, rounds, None

    try:
        soft = await run_finalize_round(
            messages=messages,
            llm=llm,
            profile=profile,
            active_model=active_model,
            tools=tools,
            allowed_tool_names=allowed_tool_names,
            disabled_tools=disabled_tools,
            emit_content=emit_content,
            emit_reasoning=emit_reasoning,
            run_id=run_id,
            hard_tool_free=False,
            on_reset=on_reset,
            prior_deliverable=final_content,
            outstanding_tool_failures=outstanding_tool_failures,
            files_expected=files_expected,
            expects_landing=expects_landing,
            ceiling_reason=reason,
            workspace_channel_dead=workspace_channel_dead,
        )
    except Exception as e:
        logger.error("engine.force_finalize_failed", reason=reason, error=str(e))
        return final_content, final_reasoning, total_usage, rounds, None

    if soft.kind == "coordination_tools":
        if soft.usage:
            total_usage = total_usage + soft.usage
        return final_content, final_reasoning, total_usage, rounds, soft

    if soft.kind == "answer":
        if soft.usage:
            total_usage = total_usage + soft.usage
        combined_content = join_segments(final_content, soft.content)
        combined_reasoning = (
            f"{final_reasoning}{soft.reasoning}" if final_reasoning else soft.reasoning
        )
        return combined_content, combined_reasoning, total_usage, rounds, None

    # Empty soft round → hard tool-free fallback.
    try:
        hard = await run_finalize_round(
            messages=messages,
            llm=llm,
            profile=profile,
            active_model=active_model,
            tools=tools,
            allowed_tool_names=allowed_tool_names,
            disabled_tools=disabled_tools,
            emit_content=emit_content,
            emit_reasoning=emit_reasoning,
            run_id=run_id,
            hard_tool_free=True,
            inject_instruction=False,
            on_reset=on_reset,
            files_expected=files_expected,
            expects_landing=expects_landing,
            ceiling_reason=reason,
            workspace_channel_dead=workspace_channel_dead,
        )
    except Exception as e:
        logger.error("engine.force_finalize_hard_failed", reason=reason, error=str(e))
        return final_content, final_reasoning, total_usage, rounds, None

    if hard.usage:
        total_usage = total_usage + hard.usage
    combined_content = join_segments(final_content, hard.content)
    combined_reasoning = (
        f"{final_reasoning}{hard.reasoning}" if final_reasoning else hard.reasoning
    )
    return combined_content, combined_reasoning, total_usage, rounds, None
