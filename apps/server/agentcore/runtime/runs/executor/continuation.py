"""Continuation entry: ``continue_run`` after suspension / human reply."""

from __future__ import annotations

import time
from dataclasses import asdict, replace

from agentcore.core.log_context import log_context
from agentcore.core.logging import get_logger
from agentcore.llm.pricing import calculate_cost
from agentcore.llm.profiles import TurnProfiles as ProfileSet
from agentcore.llm.profiles import default_turn_profiles as default_profile_set
from agentcore.llm.provider.protocol import LLMMessage, LLMProvider, TokenUsage, llm_content_text
from agentcore.runtime.approvals import ApprovalGate
from agentcore.runtime.events import (
    EventSink,
    FinishReason,
    run_completed,
    run_context,
    run_failed,
    run_started,
)
from agentcore.runtime.facts import MessageFinalFact, RunHeadFact, record_turn_fact
from agentcore.runtime.runs.constants import HANDOFF_TOOL_NAME
from agentcore.runtime.runs.contract import (
    check_contract,
)
from agentcore.runtime.runs.executor.context import (
    _context_block_payloads,
    _safe_index_files,
)
from agentcore.runtime.runs.executor.shared import (
    _apply_cutoff_reasons,
    _apply_finish_interrupt,
    _continuation_message,
    _priced_failure,
    _react_and_capture,
    run_wire_reasoning_effort,
)
from agentcore.runtime.runs.executor.started_run_close import (
    emit_run_cancelled_if_unterminated,
)
from agentcore.runtime.runs.landing_product import filter_product_landing_paths
from agentcore.runtime.runs.serialize import (
    debrief_from_transcript,
    file_products_from_transcript,
    files_touched_from_transcript,
    landing_write_failure_kind,
)
from agentcore.runtime.runs.session import RunSession
from agentcore.runtime.runs.types import (
    ContextBlock,
    RunPhase,
    RunState,
    deliverable_expects_landing,
)
from agentcore.tools.protocol import ToolContext
from agentcore.tools.registry import ToolRegistry

logger = get_logger(__name__)


def _record_continuation_run_head(
    run_id: str,
    messages: list[LLMMessage],
    *,
    from_context_blocks: bool,
) -> None:
    """Journal this continuation beat's window head (system + just-appended user).

    Diagnostic ``window_from_journal(run_id=…)`` uses this instead of the turn-level
    CEO ``turn_started``. When the beat's user was assembled from structured
    ``context_blocks``, tag ``user_origin=context_blocks`` so the UI can substitute
    those segments for the concatenated body.
    """
    system_prompt = ""
    for msg in messages:
        if msg.role == "system":
            system_prompt = llm_content_text(msg.content)
            break
    user_message = ""
    for msg in reversed(messages):
        if msg.role == "user":
            user_message = llm_content_text(msg.content)
            break
    record_turn_fact(
        RunHeadFact(
            run_id=run_id,
            system_prompt=system_prompt,
            user_message=user_message,
            user_origin="context_blocks" if from_context_blocks else "",
        ).to_fact()
    )


async def continue_run(
    *,
    session: RunSession,
    feedback: str,
    continuation_run_id: str,
    llm: LLMProvider,
    tools: ToolRegistry,
    sink: EventSink,
    base_tool_context: ToolContext,
    execution_id: str,
    profile_set: ProfileSet | None = None,
    approval_gate: ApprovalGate | None,
    context_blocks: list[ContextBlock] | None = None,
    parent_run_id: str | None = None,
    cost_role: str = "member",
) -> RunState:
    """续写 a saved worker session under the continuation's log scope.

    ``continues_run_id`` on the wire is always the session root (``session.run_id``);
    ``parent_run_id`` is the true delegation parent, not the continued run.

    ``context_blocks`` surface on ``run_context`` (用户看到的 == 结构化展示)；LLM 侧
    吃的是 ``feedback`` 经统一续干模板追加进 transcript 的内容。

    ``cost_role`` defaults to ``member`` (组队 revise / 续派).
    """
    with log_context(
        run_id=continuation_run_id,
        agent_id=continuation_run_id,
        depth=session.spec.depth,
        cost_role=cost_role,
        persona=(session.spec.role or "").strip() or None,
        parent_run_id=(
            parent_run_id
            if parent_run_id is not None
            else (session.spec.parent_run_id or None)
        ),
    ):
        return await _continue_run_scoped(
            session=session,
            feedback=feedback,
            continuation_run_id=continuation_run_id,
            llm=llm,
            tools=tools,
            sink=sink,
            base_tool_context=base_tool_context,
            execution_id=execution_id,
            profile_set=profile_set,
            approval_gate=approval_gate,
            context_blocks=context_blocks,
            parent_run_id=parent_run_id,
            cost_role=cost_role,
        )


async def _continue_run_scoped(
    *,
    session: RunSession,
    feedback: str,
    continuation_run_id: str,
    llm: LLMProvider,
    tools: ToolRegistry,
    sink: EventSink,
    base_tool_context: ToolContext,
    execution_id: str,
    profile_set: ProfileSet | None = None,
    approval_gate: ApprovalGate | None,
    context_blocks: list[ContextBlock] | None = None,
    parent_run_id: str | None = None,
    cost_role: str = "member",
) -> RunState:
    """续写 a saved worker session: same author, extended transcript, new run id."""
    profiles = profile_set or default_profile_set()
    spec = session.spec
    agent_id = continuation_run_id
    wire_parent = (
        parent_run_id if parent_run_id is not None else session.spec.parent_run_id
    )
    # 星型：continues_run_id 恒指现场根（RunSession 键）。
    sink.emit(
        run_started(
            continuation_run_id,
            agent_id,
            parent_run_id=wire_parent,
            kind=spec.kind,
            continues_run_id=session.run_id,
        )
    )
    from agentcore.runtime.runs.run_phase_emit import emit_run_phase

    emit_run_phase(sink, continuation_run_id, agent_id, "thinking")
    if context_blocks:
        sink.emit(
            run_context(continuation_run_id, agent_id, _context_block_payloads(context_blocks))
        )
    start = time.monotonic()
    inflight: list[TokenUsage] = []
    priced_model: str | None = None
    # Hoisted so an exception can hang the in-flight transcript on FAILED (same
    # recoverable-site contract as executor.node / contract hard-fail).
    messages: list[LLMMessage] = []
    try:
        profile = profiles.agent()
        from agentcore.runtime.costing import resolve_run_models

        priced_model, request_model = resolve_run_models(
            profiles, spec.model, cost_role=cost_role
        )
        from agentcore.runtime.runs.retrieval_budget import RETRIEVAL_TOOL_NAMES
        from agentcore.tools.protocol import RetrievalBudgetState

        tool_ctx = replace(
            base_tool_context,
            run_id=continuation_run_id,
            agent_id=agent_id,
            execution_id=execution_id,
            retrieval_budget=(
                RetrievalBudgetState(limit=spec.retrieval_budget)
                if spec.retrieval_budget is not None
                else None
            ),
        )
        # C3: continuations must consult the same ownership ledger as cold workers.
        # Treat the continued session root as an ancestor so write-time handoff matches
        # dispatch-time transfer (continue_from → new run_id).
        from agentcore.workspace.write_claims import resolve_write_coordinator

        coord = resolve_write_coordinator(
            execution_id=execution_id,
            fallback=getattr(base_tool_context, "write_coordinator", None),
        )
        prior_anc: frozenset[str] = frozenset(
            getattr(base_tool_context, "write_ancestors", frozenset()) or ()
        )
        tool_ctx = replace(
            tool_ctx,
            write_coordinator=coord,
            write_ancestors=frozenset(set(prior_anc) | {session.run_id}),
        )
        messages = list(session.transcript)
        citations: list[dict] = []
        worker_tools = tools
        # 真纯丙：续派也不再靠 spec.tools 白名单收窄；H2：prose 不再硬卸写盘。
        allowed_tools = None
        if spec.retrieval_budget == 0:
            from agentcore.runtime.runs.executor.shared import _registry_without

            worker_tools = _registry_without(worker_tools, *RETRIEVAL_TOOL_NAMES)
            if allowed_tools is not None:
                allowed_tools = [t for t in allowed_tools if t not in RETRIEVAL_TOOL_NAMES]
        # Same as executor.node: restricted allow-list must still keep handoff.
        if allowed_tools is not None and HANDOFF_TOOL_NAME not in allowed_tools:
            allowed_tools = [*allowed_tools, HANDOFF_TOOL_NAME]
        finish_override: list[FinishReason] = []
        cutoff_reasons: list[str] = []
        tool_failures: list[dict] = []
        from agentcore.runtime.suspension import turn_evidence_ledger as _turn_ledger_var


        messages.append(_continuation_message(feedback))
        _record_continuation_run_head(
            continuation_run_id, messages, from_context_blocks=bool(context_blocks)
        )
        content, reasoning, round_usage, round_rounds = await _react_and_capture(
            messages,
            llm=llm,
            tools=worker_tools,
            sink=sink,
            tool_ctx=tool_ctx,
            profile=profile,
            turn_model=request_model,
            allowed_tools=allowed_tools,
            run_id=continuation_run_id,
            agent_id=agent_id,
            citation_sink=citations,
            approval_gate=approval_gate,
            usage_sink=inflight,
            finish_override_sink=finish_override,
            cutoff_reason_sink=cutoff_reasons,
            tool_failure_sink=tool_failures,
            turn_evidence_ledger=_turn_ledger_var.get(),
            ledger_registrant=f"worker:{agent_id}",
            expects_landing=(
                spec.deliverable is not None
                and deliverable_expects_landing(spec.deliverable)
            ),
        )

        duration_ms = int((time.monotonic() - start) * 1000)
        usage = round_usage.as_dict()
        cost = asdict(calculate_cost(priced_model, round_usage))
        touched_for_gate = files_touched_from_transcript(messages)
        deliverable = spec.deliverable
        workspace_paths = list(touched_for_gate)
        if deliverable and deliverable.artifacts:
            live_index = await _safe_index_files(tool_ctx.backend)
            workspace_paths = list(dict.fromkeys([*live_index, *touched_for_gate]))
        artifacts = (
            list(deliverable.artifacts)
            if deliverable is not None and deliverable.artifacts
            else None
        )
        product_written = len(
            filter_product_landing_paths(touched_for_gate, artifacts)
        )
        verdict = check_contract(
            content,
            deliverable,
            files_written=product_written,
            debrief=debrief_from_transcript(messages),
            workspace_paths=workspace_paths,
            landing_failure_kind=landing_write_failure_kind(messages),
        )
        record_turn_fact(
            MessageFinalFact(
                run_id=continuation_run_id, content=content, reasoning=reasoning
            ).to_fact()
        )
        debrief = debrief_from_transcript(messages)
        products = file_products_from_transcript(messages)
        touched = [p.path for p in products]
        warnings = [] if verdict.ok else list(verdict.failures)
        warnings, debrief = _apply_finish_interrupt(
            finish_override,
            warnings=warnings,
            debrief=debrief,
            content=content,
            files_touched=touched,
            run_id=continuation_run_id,
        )
        warnings = _apply_cutoff_reasons(cutoff_reasons, warnings=warnings)
        from agentcore.runtime.runs.file_acceptance import (
            build_file_acceptance,
            path_rejections_from_contract_messages,
        )

        path_rej = path_rejections_from_contract_messages(
            [*verdict.failures, *verdict.soft_failures]
        )
        file_acceptance = build_file_acceptance(
            touched,
            phase=RunPhase.COMPLETED,
            path_rejections=path_rej,
            products=products,
        )
        sink.emit(
            run_completed(
                continuation_run_id,
                agent_id,
                output_summary=(debrief or {}).get("summary", ""),
                duration_ms=duration_ms,
                role="member",
                model=priced_model,
                usage=usage,
                cost=cost,
                reasoning_effort=run_wire_reasoning_effort(request_model, profile),
                debrief=debrief,
                output_files=touched or None,
            )
        )
        return RunState(
            phase=RunPhase.COMPLETED,
            content=content,
            reasoning=reasoning,
            warnings=warnings,
            citations=citations,
            model=priced_model,
            duration_ms=duration_ms,
            rounds=round_rounds,
            files_touched=touched,
            file_acceptance=file_acceptance,
            tool_failures=list(tool_failures),
            debrief=debrief,
            usage=usage,
            cost=cost,
            transcript=messages,
        )
    except Exception as e:  # noqa: BLE001 — surface any continuation failure to UI/state
        duration_ms = int((time.monotonic() - start) * 1000)
        partial = inflight[0] if inflight else TokenUsage()
        from agentcore.runtime.runs.error_signal import run_error_signal

        signal = run_error_signal(e)
        logger.error(
            "run.continuation_failed",
            run_id=continuation_run_id,
            error=str(signal.exc),
            retryable=signal.retryable,
            error_code=signal.error_code,
            exc_info=True,
        )
        has_partial = bool(partial.input_tokens or partial.output_tokens)
        sink.emit(
            run_failed(
                continuation_run_id,
                agent_id,
                str(signal.exc),
                failure_kind="call",
                error_code=signal.error_code,
                retryable=signal.retryable,
                retry_after=signal.retry_after,
                usage=partial.as_dict() if has_partial else None,
                cost=asdict(calculate_cost(priced_model, partial))
                if priced_model and has_partial
                else None,
            )
        )
        from agentcore.runtime.runs.salvage import (
            content_from_transcript,
            freeze_partial_transcript,
        )

        frozen = freeze_partial_transcript(messages) if messages else []
        return _priced_failure(
            str(signal.exc),
            model=priced_model,
            usage=partial,
            rounds=0,
            duration_ms=duration_ms,
            retryable=signal.retryable,
            error_code=signal.error_code or "",
            retry_after=signal.retry_after,
            transcript=frozen or None,
            content=content_from_transcript(frozen) if frozen else "",
        )
    finally:
        # CancelledError bypasses except Exception: close the journal if we started.
        emit_run_cancelled_if_unterminated(
            sink, continuation_run_id, agent_id, execution_id=execution_id
        )
        # Browser B: same run-bind release as executor.node (continuation uses a new run id).
        try:
            from agentcore.runtime.browser.registry import default_browser_session_registry

            default_browser_session_registry().unbind_run(continuation_run_id)
        except Exception:  # noqa: BLE001 - teardown must not fail the continuation path
            logger.warning("browser.unbind_run_failed", run_id=continuation_run_id)
