"""The ProjectedTurn oracle: fold an SSE event vector → the normalized judge state.

This is the backend-authoritative twin of the frontend folds (mobile
``src/protocol/fold.ts``; desktop ``stores/execution.ts`` + ``streamConversation``).
Its output IS the golden every端 must match (前端技术与架构 §十 SSE 与协议一致性).

Semantics are deliberately a port of the PROVEN frontend/runtime projections, so
the oracle never invents behavior the product doesn't already have:

- the 思考·正文·工具 ``process`` timeline mirrors ``EventSink._accumulate_process``
  (reasoning/content deltas coalesce; one step per captain tool call resolved by its
  tool_use_end; zero-width positional markers — ``checkpoint`` / ``ask`` at their
  *_required — fix where the interaction cards render in chronological order;
  ``ask_user`` tool steps are dropped, the checkpoint marker stands in), parity with
  ``process_timeline()`` (which only goes None for a turn with no structural step);
- ``content`` / ``reasoning`` accumulate the bubble's deltas; a delta flagged
  ``replace`` carries a WHOLE open block (attach 回放段) and swaps the channel's tail
  block instead of appending;
- ``status`` / ``interactions[]`` fold the gate state machine (a gate *_required pauses,
  its *_resolved resumes when no gate remains pending; a paused turn's stream may end
  at the *_required). Full interaction lifecycle (pending|resolved|orphaned) is projected
  via :func:`fold_interactions` (runtime journal fold — single implementation);
- ``cost`` / ``finishReason`` come from message_end (回合总账);
  ``outcome`` is ``message_end.outcome`` or the batch-bit aggregate
  (``partial_failure`` / product already landed).

Output keys are the camelCase ProjectedTurn shape (see
``packages/protocol-conformance/src/projectedTurn.ts``); wire-shaped leaves
(usage / cost / tool arguments / process step) are carried verbatim (snake_case kept).
"""

from __future__ import annotations

from typing import Any

from agentcore.runtime.engine.tool_channel_redirect import process_tool_status_from_end
from agentcore.runtime.events.journal_config import cap_process_result
from agentcore.runtime.events.sink import MARKER_STANDIN_TOOLS
from agentcore.runtime.events.types import is_live_event_type
from agentcore.runtime.interaction import GATE_KINDS
from agentcore.runtime.journal.pending_interactions import (
    fold_interactions,
    project_interaction_leaf,
)
from agentcore.runtime.turn.outcome import resolve_turn_outcome

# message_end.finish_reason → terminal TurnStatus (parity with TS
# `@agentcore/protocol-fold-kit` turnStatusFromFinish / FINISH_TO_STATUS).
_FINISH_TO_STATUS: dict[str, str] = {
    "end_turn": "completed",
    "max_rounds": "completed",
    "degraded": "completed",
    "unproductive": "completed",
    "error": "failed",
    "cancelled": "cancelled",
    # Crash / lease-sweeper salvage (流式回复持久化 §3.4 / P4): incomplete turn kept as
    # cancelled-class terminal so the bubble offers retry, not a completed chip.
    "interrupted": "cancelled",
    # 挂起即收口 (②): a turn that ended AT a durable checkpoint (ask_user blocking /
    # plan_review) finalizes with finish_reason=paused — the stream carries a terminal
    # message_end yet the turn is NOT done. It must STAY paused (gate *_required already
    # parked interactions[]; message_end only adds finishReason + cost), so the resume
    # card renders, NOT a completed bubble. Without this the trailing message_end would
    # fall through to "completed" and erase the pause.
    "paused": "paused",
}


def project_turn(events: list[dict[str, Any]]) -> dict[str, Any]:
    """Fold an ordered SSE event vector into the normalized ProjectedTurn dict."""
    content = ""
    reasoning = ""
    # 收到的上下文 · CEO 侧 (上下文传递可视化): the captain run id (its kind=captain
    # run_started) + the structured opening context it was fed (system/history/request),
    # routed turn-level — the CEO is the bubble above the graph, not a peer node.
    captain_context: list[dict[str, Any]] = []
    process: list[dict[str, Any]] = []
    citations: list[dict[str, Any]] = []
    evidence_ledger: list[dict[str, Any]] = []
    cited_ids: list[str] = []
    finish_reason: str | None = None
    explicit_outcome: str | None = None
    cost: dict[str, Any] | None = None
    saw_error = False
    # Latest SSE ``error`` payload (turn-level face authority when content empty).
    turn_error: dict[str, str] | None = None
    # 跨回合流 vs 同回合 resume：仅 message_id 变化时清空气泡正文（见 message_start）。
    last_message_id: str | None = None
    # 预检警告（turn_warning）：P2 DURABLE。
    turn_warning: str | None = None
    # 裸聊写盘自动建文件夹（auto_folder_created，§5.4 裸聊行）：DURABLE；对话内不再渲染。
    auto_folder: dict[str, Any] | None = None
    # 运行中用户插话（user_interjection，经典+协调共用）：同 interjection_id 保最新 status
    # （含 injected）。DURABLE。
    user_interjections: list[dict[str, Any]] = []
    _user_interjection_by_id: dict[str, int] = {}
    def has_marker(kind: str, key: str, value: str) -> bool:
        """Whether a positional marker (team / checkpoint / ask / plan_review) for
        ``value`` is already in the timeline (multi-batch / replay dedup)."""
        return any(s.get("kind") == kind and s.get(key) == value for s in process)

    for ev in events:
        etype = ev.get("type") or ""
        p = ev.get("payload") or {}
        if not is_live_event_type(etype):
            continue

        if etype == "message_start":
            # 跨回合流：message_id 变化 = 新助手气泡 → 清空正文/过程时间线；
            # 同 message_id = 挂起恢复重开同一气泡 → 保留已累积正文（pause→resume）。
            # full_replay = attach 回放段段首：服务端明说「这段是本回合全量重放」，
            # 无条件重置本回合流式态再折后续帧——不靠 id 与屏上气泡比对猜（猜错叠正文）。
            mid = str(p.get("message_id") or "")
            new_bubble = last_message_id is None or (mid and mid != last_message_id)
            if p.get("full_replay") or new_bubble:
                content = ""
                reasoning = ""
                process = []
                finish_reason = None
                explicit_outcome = None
                cost = None
                turn_error = None
            if mid:
                last_message_id = mid

        elif etype == "content_delta":
            # replace = 整块帧（attach 回放段专用）：delta 是该通道末尾那个仍开放的文本块的
            # 当前全文，不是增量。末尾确实是开放正文块就整块换掉（标量退掉旧块再接新块），
            # 否则（工具/标记步已把它闭合、或本回合还没正文）当普通新块折。
            delta = p.get("delta") or ""
            tail = process[-1] if process and process[-1].get("kind") == "content" else None
            if p.get("replace") and tail is not None:
                content = content.removesuffix(tail["text"]) + delta
                tail["text"] = delta
            else:
                content += delta
                if delta:
                    if tail is not None:
                        tail["text"] += delta
                    else:
                        process.append({"kind": "content", "text": delta})

        elif etype == "content_reset":
            # 草稿丢弃信号：引擎丢弃已流式的这一版正文、发 content_reset（reason 说明为何）。
            # 该事件进 _history（重连回放重发），故 oracle 必须与三端 fold 一致：清正文标量 +
            # 弹掉 process 尾部连续 content 步（reasoning/tool 是真实过程，保留），让重写版从
            # 干净态重累积——否则会把「违规版+修正版」拼在一起。
            content = ""
            while process and process[-1].get("kind") == "content":
                process.pop()

        elif etype == "reasoning_delta":
            delta = p.get("delta") or ""
            tail = process[-1] if process and process[-1].get("kind") == "reasoning" else None
            if p.get("replace") and tail is not None:
                reasoning = reasoning.removesuffix(tail["text"]) + delta
                tail["text"] = delta
            else:
                reasoning += delta
                if delta:
                    if tail is not None:
                        tail["text"] += delta
                    else:
                        process.append({"kind": "reasoning", "text": delta})

        elif etype == "tool_use_start":
            # A marker-standin call (ask_user) is represented by its `checkpoint` marker
            # instead of a tool step. `delegate` is NOT a stand-in any more: the `team`
            # marker that used to stand in for it is gone, so it is an ordinary step.
            if p.get("tool_name") not in MARKER_STANDIN_TOOLS:
                process.append(
                    {
                        "kind": "tool",
                        "id": p.get("tool_call_id", ""),
                        "tool_name": p.get("tool_name", ""),
                        "arguments": p.get("arguments") or {},
                        "result": None,
                        "status": "running",
                    }
                )

        elif etype == "tool_use_end":
            call_id = p.get("tool_call_id", "")
            result = cap_process_result(p.get("result"))
            display = p.get("display")
            failure = p.get("failure")
            if p.get("tool_name") in MARKER_STANDIN_TOOLS:
                continue
            for step in reversed(process):
                if step.get("kind") == "tool" and step.get("id") == call_id:
                    step["result"] = result
                    step["status"] = process_tool_status_from_end(p)
                    if display is not None:
                        step["display"] = display
                    if failure is not None:
                        step["failure"] = failure
                    break

        elif etype == "citations":
            citations = list(p.get("citations") or [])

        elif etype == "evidence_ledger":
            # Turn 级台账通道：entries 权威覆盖；否则 merge delta（按 id）。
            full = p.get("entries")
            if isinstance(full, list):
                evidence_ledger = list(full)
            else:
                for entry in p.get("delta") or []:
                    if not isinstance(entry, dict):
                        continue
                    eid = entry.get("id")
                    if not eid:
                        continue
                    replaced = False
                    for i, existing in enumerate(evidence_ledger):
                        if existing.get("id") == eid:
                            evidence_ledger[i] = entry
                            replaced = True
                            break
                    if not replaced:
                        evidence_ledger.append(entry)
            if "cited_ids" in p and isinstance(p.get("cited_ids"), list):
                cited_ids = [str(x) for x in p["cited_ids"]]

        elif etype == "run_context":
            # 收到的上下文 (上下文传递可视化): single-agent emits run_context without
            # run_started(kind=captain); there is no worker run to route to any more, so
            # every block is the CEO's — turn-level captainContext.
            captain_context.extend(p.get("blocks") or [])

        elif etype in (
            "team_preview_required",
            "team_preview_resolved",
            "team_note_posted",
            "plan_review_required",
            "plan_review_resolved",
        ):
            # Retired kickoff / plan_review pairs — skip (old journal may still carry them).
            pass

        elif etype == "approval_required":
            # 统一时间线二期 D3/D5: positional `approval` marker at required 时刻；行渲染由
            # resolved 门控（pending 标记在、行不显）。Gate lifecycle → fold_interactions.
            aid = p.get("approval_id") or ""
            if aid and not has_marker("approval", "approval_id", aid):
                process.append({"kind": "approval", "approval_id": aid})

        elif etype == "approval_resolved":
            pass

        elif etype == "checkpoint_required":
            cid = p.get("checkpoint_id", "")
            # 检查点时间线落点: positional marker so the card replays at its real spot
            # (card body folds separately, keyed by id). Mirrors EventSink — do not
            # drop bubble text here. Absorb is ``content_reset(reason=ask_user)`` only
            # when the engine folded this round's prose into the card.
            if cid and not has_marker("checkpoint", "checkpoint_id", cid):
                process.append({"kind": "checkpoint", "checkpoint_id": cid})

        elif etype == "checkpoint_resolved":
            pass

        elif etype == "error":
            saw_error = True
            code = str(p.get("code") or "").strip() or "LLM_ERROR"
            message = str(p.get("message") or "").strip()
            turn_error = {"code": code, "message": message}

        elif etype == "message_end":
            finish_reason = p.get("finish_reason")
            cost = p.get("cost")
            raw_outcome = p.get("outcome")
            if raw_outcome in ("ok", "partial", "paused", "error"):
                explicit_outcome = str(raw_outcome)

        elif etype == "turn_warning":
            msg = p.get("message")
            if isinstance(msg, str) and msg.strip():
                turn_warning = msg

        elif etype == "auto_folder_created":
            fid = p.get("folder_id")
            if isinstance(fid, str) and fid.strip():
                auto_folder = {"folderId": fid, "name": str(p.get("name") or "")}

        elif etype == "user_interjection":
            iid = str(p.get("interjection_id") or "").strip()
            if not iid:
                continue
            # 零宽 positional marker（与 team/ask/checkpoint 同构）：同 id 首次出现时
            # 按事件流顺序钉到 process 末尾；后续状态更新只改旁路，不重复落标记。
            if not has_marker("user_interjection", "interjection_id", iid):
                process.append({"kind": "user_interjection", "interjection_id": iid})
            leaf: dict[str, Any] = {
                "interjectionId": iid,
                "content": str(p.get("content") or ""),
                "status": str(p.get("status") or "received"),
                "note": p.get("note") if isinstance(p.get("note"), str) else None,
            }
            raw_atts = p.get("attachments")
            if isinstance(raw_atts, list) and raw_atts:
                atts_out: list[dict[str, Any]] = []
                for a in raw_atts:
                    if not isinstance(a, dict):
                        continue
                    name = a.get("name")
                    if not isinstance(name, str) or not name.strip():
                        continue
                    entry: dict[str, Any] = {
                        "name": name,
                        "binary": bool(a.get("binary")),
                    }
                    wp = a.get("workspace_path")
                    if isinstance(wp, str) and wp.strip():
                        entry["workspacePath"] = wp
                    atts_out.append(entry)
                if atts_out:
                    leaf["attachments"] = atts_out
            raw_mentions = p.get("agent_mentions")
            if isinstance(raw_mentions, list) and raw_mentions:
                mentions_out: list[dict[str, Any]] = []
                for m in raw_mentions:
                    if not isinstance(m, dict):
                        continue
                    agent_id = str(m.get("agent_id") or "").strip()
                    role = str(m.get("role") or "").strip()
                    if not agent_id or not role:
                        continue
                    mentions_out.append({"agentId": agent_id, "role": role})
                if mentions_out:
                    leaf["agentMentions"] = mentions_out
            idx = _user_interjection_by_id.get(iid)
            if idx is None:
                _user_interjection_by_id[iid] = len(user_interjections)
                user_interjections.append(leaf)
            else:
                user_interjections[idx] = leaf

        else:
            # message_start / turn_saved / title_generated / followups_generated /
            # host_op_required / tool_progress / workspace_op_required /
            # handoff_* / turn_queued / turn_queue_started / turn_queue_cancelled /
            # interaction_orphaned / escalation_* (run escalations folded above) —
            # not part of the normalized turn judge state beyond interactions[] fold
            # (no-op here). Mirrored by the frontend folds' assertNever switch
            # so the set stays in lockstep.
            pass

    # Interactions[] — single fold implementation (runtime pending_interactions).
    interactions = [
        project_interaction_leaf(rec) for rec in fold_interactions(events)
    ]
    gate_pending = any(
        i.get("status") == "pending" and i.get("kind") in GATE_KINDS for i in interactions
    )
    if finish_reason is not None:
        status = _FINISH_TO_STATUS.get(finish_reason or "", "completed")
    elif saw_error:
        status = "failed"
    elif gate_pending:
        status = "paused"
    else:
        status = "running"

    outcome = resolve_turn_outcome(
        events=events,
        finish_reason=finish_reason,
        has_error=saw_error,
        explicit=explicit_outcome,
        running=status == "running",
    )

    return {
        "status": status,
        "finishReason": finish_reason,
        "outcome": outcome,
        "error": turn_error,
        "content": content,
        "reasoning": reasoning,
        # 收到的上下文 · CEO 侧 (上下文传递可视化, 通道①): turn-level, present on every turn the
        # captain emitted run_context for (pure chat included), [] otherwise.
        "captainContext": captain_context,
        # The CEO's inline timeline — carried for single-agent AND multi-agent turns
        # (统一团队时间线): besides reasoning/content/tool steps it carries zero-width
        # POSITIONAL MARKERS — `team` (the collaboration graph slot, dropped at run_plan),
        # `checkpoint` / `ask` / `plan_review` (interaction cards), `user_interjection`
        # (mid-turn steer / 协调插话，同 id 首次 received 钉位) — fixing where each
        # non-text element renders in chronological order, worker activity rides
        # A pure reasoning/content turn builds no structural step (the
        # live persist gate then stores no process, matching the fold).
        "process": process,
        "citations": citations,
        "evidenceLedger": evidence_ledger,
        "citedIds": cited_ids,
        "interactions": interactions,
        "cost": cost,
        "turnWarning": turn_warning,
        # 裸聊自动建文件夹（auto_folder_created）：{folderId, name}，null 当本回合没建。
        "autoFolder": auto_folder,
        # 协调中用户插话：同 interjectionId 保最新，[] when none.
        "userInterjections": user_interjections,
    }
