"""Journal projection (read path: ordered facts → runs payload / LLM window / resume seed)."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from agentcore.runtime.events import _JOURNAL_SURFACE_TYPES, EventType, FinishReason
from agentcore.runtime.events.payloads.process import PROCESS_STEP_KINDS
from agentcore.runtime.events.types import is_live_event_type
from agentcore.runtime.facts import EXECUTION_ONLY_KINDS, FactKind, pre_pause_from_journal

from .entries import _PROCESS_PREFIX, _RUN_PROCESS_PREFIX, KIND_TURN_END

if TYPE_CHECKING:
    from agentcore.llm.provider.protocol import LLMMessage

# Product-bearing close frames (completed / failed). Occupancy also includes
# cancelled / skipped — those live on RUN_CLOSE_EVENT_TYPES, not here.


def _upsert_tool_step(steps: list[dict[str, Any]], step: dict[str, Any]) -> None:
    """Append a tool step, or replace an earlier row with the same ``id`` (last wins).

    Progressive persist may compensate a stale ``status=running`` ``process_tool`` with
    a later terminal fact; cold reload must surface the terminal row only.
    """
    tid = step.get("id")
    if tid:
        for i, existing in enumerate(steps):
            if existing.get("kind") == "tool" and existing.get("id") == tid:
                steps[i] = step
                return
    steps.append(step)


def _append_process_step(steps: list[dict[str, Any]], step: dict[str, Any]) -> None:
    """Append a non-tool process step (kinds not in the live union skipped)."""
    kind = step.get("kind")
    if kind not in PROCESS_STEP_KINDS:
        return
    steps.append(step)


def runs_from_entries(entries: list[dict[str, Any]] | None) -> dict[str, Any] | None:
    """Project ordered journal entries back into a ``runs`` replay payload (DISPLAY)."""
    if not entries:
        return None
    events: list[dict[str, Any]] = []
    process: list[dict[str, Any]] = []
    finish_reason: str | None = None
    turn_error: dict[str, Any] | None = None
    captain_context: list[dict[str, Any]] | None = None
    turn_warning: str | None = None
    auto_folder: dict[str, Any] | None = None
    for entry in entries:
        kind = entry.get("kind") or ""
        payload = entry.get("payload") or {}
        if kind == KIND_TURN_END:
            finish_reason = payload.get("finish_reason")
            turn_error = payload.get("error")
        elif kind == FactKind.MESSAGE_FINAL.value:
            continue
        elif kind in EXECUTION_ONLY_KINDS:
            continue
        elif kind.startswith(_PROCESS_PREFIX):
            suffix = kind[len(_PROCESS_PREFIX) :]
            if suffix == "tool":
                _upsert_tool_step(process, payload)
            else:
                _append_process_step(process, payload)
        elif kind.startswith(_RUN_PROCESS_PREFIX):
            continue
        else:
            if not is_live_event_type(kind):
                continue
            if kind == EventType.RUN_CONTEXT.value:
                if captain_context is None:
                    captain_context = []
                captain_context.extend(payload.get("blocks") or [])
            elif kind == EventType.TURN_WARNING.value:
                msg = payload.get("message")
                if isinstance(msg, str) and msg.strip():
                    turn_warning = msg
            elif kind == EventType.AUTO_FOLDER_CREATED.value:
                fid = payload.get("folder_id")
                if isinstance(fid, str) and fid.strip():
                    auto_folder = {
                        "folder_id": fid,
                        "name": payload.get("name") or "",
                    }
            events.append({"type": kind, "payload": payload, "timestamp": entry.get("ts")})
    if not process:
        snap = pre_pause_from_journal(entries)
        if snap is not None and snap.process:
            process = list(snap.process)
    if not any(e["type"] in _JOURNAL_SURFACE_TYPES for e in events):
        events = []
    if (
        not events
        and not process
        and not captain_context
        and not turn_error
        and not turn_warning
        and not auto_folder
        and (finish_reason is None or finish_reason == FinishReason.END_TURN.value)
    ):
        return None
    runs: dict[str, Any] = {"events": events, "finish_reason": finish_reason}
    if process:
        runs["process"] = process
    if captain_context is not None:
        runs["captain_context"] = captain_context
    if turn_error is not None:
        runs["error"] = turn_error
    if turn_warning is not None:
        runs["turn_warning"] = turn_warning
    if auto_folder is not None:
        runs["auto_folder"] = auto_folder
    return runs


def window_from_journal(
    entries: list[dict[str, Any]] | None,
    *,
    run_id: str | None = None,
    history: list[LLMMessage] | None = None,
) -> list[LLMMessage] | None:
    """Project a turn's journal facts into ONE run's LLM window (EXECUTION).

    The execution-side counterpart of :func:`runs_from_entries`: where that rebuilds
    the *display* runs payload, this folds the §8.3 execution facts back into the
    ``list[LLMMessage]`` the engine actually fed the model — the same shape the live
    captain transcript / a worker's ``messages`` take, so resume can feed it straight
    back and the conformance golden can assert it ``==`` the transcript at a pause
    (执行级事件溯源 §8.3, the ``window_from_journal`` projection).

    Correct-by-construction — only outputs are journaled, so the window is the fold of
    all prior facts (no quadratic input duplication):

    - ``run_head`` (per ``run_id``) → a **worker / continuation** head: ``system`` +
      opening ``user`` captured when that run assembled its task-prompt. Preferred
      whenever present so a worker is never falsely headed by the CEO turn prompt.
    - ``turn_started`` → the **captain** head: frozen node-0 ``system`` + optional
      DeepSeek in-history extra system + optional ``[系统提示]`` envelope user +
      the real ``user`` message, with ``history`` (prior turns — supplied by the
      caller, since the facts carry only its length) spliced between node 0 and
      the extra system exactly as the executor builds it. Used only when the
      target has no ``run_head`` (captain / legacy unscoped fold). Journals
      without ``turn_envelope`` / ``in_history_system`` fold as before.
    - each ``llm_call`` of the target run that carried ``tool_calls`` → the ``assistant``
      message (``content`` / ``reasoning_content`` echoed verbatim — DeepSeek thinking
      mode 400s without the reasoning on a tool-call turn, see 平台LLM接入 · DeepSeek
      易错 — plus the
      ``tool_calls``), followed by one ``tool`` message per **completed** call (result
      matched by ``tool_call_id`` from the execution ``tool_call`` fact — the FULL
      post-annotation text the round carried, 边界① cleared). A call with no ``tool_call``
      fact is the SUSPENDED one (the pause happens inside ``ask_user`` / ``delegate``,
      which blocks before the fact is recorded): no tool message, so the window ends at
      the assistant exactly as the paused transcript does. A no-tool ``llm_call`` is the
      turn's final answer — the loop *returns* it, never appends it.
    - each engine-injected ``note`` (NUDGE / FINALIZE / circuit-breaker / reflection)
      belonging to the target run (by the note's own ``run_id``, 边界② cleared) → a
      ``user`` message, exactly as the loop injects it — so a captain note injected
      mid-delegate still folds into the captain window.

    ``run_id`` scopes a multi-agent turn to one run; ``None`` infers the captain (the
    run of the first ``role="captain"`` round_boundary — the resume target, whose head
    is ``turn_started``). Returns ``None`` when neither a usable head nor any folded
    rounds exist (a display-only journal).
    """
    if not entries:
        return None
    from agentcore.llm.provider.protocol import LLMMessage, ToolCall, ToolCallFunction

    # Head anchors + (when unscoped) the captain run to fold: one pass for both.
    started: dict[str, Any] | None = None
    run_heads: dict[str, dict[str, Any]] = {}
    run_roles: dict[str, str] = {}
    captain_id: str | None = None
    target = run_id
    for entry in entries:
        kind = entry.get("kind") or ""
        payload = entry.get("payload") or {}
        if kind == FactKind.TURN_STARTED.value and started is None:
            started = payload
        elif kind == FactKind.RUN_HEAD.value:
            rid = payload.get("run_id") or ""
            if rid and rid not in run_heads:
                run_heads[rid] = payload
        elif kind == FactKind.ROUND_BOUNDARY.value:
            rid = payload.get("run_id") or ""
            role = payload.get("role") or ""
            if rid and rid not in run_roles:
                run_roles[rid] = role
            if role == "captain" and captain_id is None:
                captain_id = rid
                if target is None:
                    target = rid
    if target is None:
        # No captain round_boundary (degenerate / single-run) → fold the first run.
        for entry in entries:
            if (entry.get("kind") or "") == FactKind.ROUND_BOUNDARY.value:
                target = (entry.get("payload") or {}).get("run_id") or ""
                break

    run_head = run_heads.get(target) if target else None
    target_role = run_roles.get(target or "") if target else None
    # Captain head (turn_started) only when this fold is the captain / unscoped path.
    # A worker without ``run_head`` (legacy journal) must NOT inherit the CEO prompt.
    use_turn_started = run_head is None and started is not None and (
        run_id is None
        or (captain_id is not None and target == captain_id)
        or target_role == "captain"
        or (target_role is None and captain_id is None and started is not None)
    )

    # Index each tool result by tool_call_id from the execution ``tool_call`` fact (the
    # FULL post-annotation result the round actually carried — NOT the forwarded display
    # ``tool_use_end``, whose text predates the CEO citation fold, 边界① cleared). The
    # assistant→tool pairing matches on tool_call_id (globally unique), so a worker's
    # tools never bleed into the captain window.
    tool_results: dict[str, str] = {}
    for entry in entries:
        if (entry.get("kind") or "") == FactKind.TOOL_CALL.value:
            payload = entry.get("payload") or {}
            tcid = payload.get("tool_call_id")
            if tcid:
                tool_results[tcid] = payload.get("result") or ""

    # Head selection:
    #   1. ``run_head`` for the target → worker / continuation (no conversation history)
    #   2. else ``turn_started`` → captain (or unscoped) head + caller history
    #   3. else empty head (legacy worker journal without run_head — honest rounds-only)
    window: list[LLMMessage] = []
    if run_head is not None:
        window.append(LLMMessage(role="system", content=run_head.get("system_prompt") or ""))
        window.append(LLMMessage(role="user", content=run_head.get("user_message") or ""))
    elif use_turn_started and started is not None:
        from agentcore.runtime.resolve.prompt.envelope import opening_ceo_messages

        window.extend(
            opening_ceo_messages(
                system_prompt=started.get("system_prompt") or "",
                history=history,
                turn_envelope=started.get("turn_envelope") or "",
                user_content=started.get("user_message") or "",
                in_history_system=started.get("in_history_system") or "",
            )
        )
    elif started is None and run_head is None and not target:
        return None

    # Fold the target run's rounds in stream order: assistant (+ its tool results),
    # then any active-run note, mirroring how react_loop mutates ``messages``.
    active_run: str | None = None
    for entry in entries:
        kind = entry.get("kind") or ""
        payload = entry.get("payload") or {}
        if kind == FactKind.ROUND_BOUNDARY.value:
            active_run = payload.get("run_id") or ""
        elif kind == FactKind.LLM_CALL.value:
            if payload.get("run_id") != target:
                continue
            tool_calls = payload.get("tool_calls") or []
            if not tool_calls:
                # A no-tool round is the turn's final answer (the loop returns it),
                # not part of the window the next round would have seen.
                continue
            window.append(
                LLMMessage(
                    role="assistant",
                    content=payload.get("content") or None,
                    tool_calls=[
                        ToolCall(
                            id=tc.get("id") or "",
                            type=tc.get("type") or "function",
                            function=ToolCallFunction(
                                name=(tc.get("function") or {}).get("name") or "",
                                arguments=(tc.get("function") or {}).get("arguments") or "",
                            ),
                        )
                        for tc in tool_calls
                    ],
                    reasoning_content=payload.get("reasoning_content") or None,
                )
            )
            for tc in tool_calls:
                tcid = tc.get("id") or ""
                # Append a tool message ONLY when the call actually completed (a
                # ``tool_use_end`` fact exists). The pause itself happens INSIDE the
                # suspended call (``ask_user`` / ``delegate``): it emitted ``tool_use_
                # start`` but no ``tool_use_end``, and the live transcript ends at the
                # assistant message with the result still pending (resume appends it).
                # So a missing result means "suspended / in-flight", NOT "empty result"
                # — keying on presence keeps the window == the paused transcript.
                if tcid in tool_results:
                    window.append(
                        LLMMessage(
                            role="tool",
                            content=tool_results[tcid],
                            tool_call_id=tcid,
                        )
                    )
        elif kind == FactKind.NOTE.value:
            # Attribute by the note's OWN run_id (边界② cleared), so a captain note
            # injected while a delegated worker is the active run still folds into the
            # captain window. Fall back to the active run for a note that carries no
            # run_id (a degenerate / pre-Phase-2 stream).
            note_run = payload.get("run_id") or active_run
            if note_run == target:
                window.append(
                    LLMMessage(
                        role=payload.get("role") or "user",
                        content=payload.get("content") or "",
                    )
                )
    if not window:
        return None
    return window


def completed_from_journal(
    entries: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    """Retired multi-agent worker seed fold (always empty in single-agent mode)."""
    _ = entries
    return {}


def plan_from_journal(entries: list[dict[str, Any]] | None) -> Any | None:
    """Retired multi-agent DAG plan fold (always None in single-agent mode)."""
    _ = entries
    return None


def execution_id_from_journal(
    journal_entries: list[dict[str, Any]] | None = None,
    display_journal: list[dict[str, Any]] | None = None,
) -> str | None:
    """Retired multi-agent run_plan execution_id lookup (always None in single-agent)."""
    _ = (journal_entries, display_journal)
    return None
