"""Independent guard for the ProjectedTurn oracle (前端技术与架构 §十 SSE 与协议一致性).

The `pnpm conformance` gate proves "mobile fold == oracle golden"; this proves the
oracle itself is correct with HAND-VERIFIED expectations, so a correlated bug (oracle
and a fold making the same mistake) can't pass both. Runs the full export pipeline
(vector → serialize → project), the exact bytes the golden is written from.

**Coverage is a curated subset, not every vector.** Failure / abort / gate-lifecycle
faces live in the sibling ``test_conformance_projection_failures``; the rest of the
vector set rides `pnpm conformance` alone. ``test_sentinel_coverage_ratchet`` at the
bottom pins how large that uncovered remainder is allowed to be, so a new vector either
gets a hand-verified assertion or has to widen the baseline in the PR diff.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from agentcore.conformance.export import build_fixtures
from agentcore.conformance.vectors import VECTORS
from agentcore.runtime.interaction import GATE_KINDS


def _pending_gates(p: dict) -> list[dict]:
    """Gate interactions still awaiting the user (legacy pendingInteraction slot)."""
    return [
        i
        for i in p["interactions"]
        if i.get("status") == "pending" and i.get("kind") in GATE_KINDS
    ]


@pytest.fixture(scope="module")
def projected() -> dict[str, dict]:
    return {fx["name"]: fx["projected"] for fx in build_fixtures()}


def test_ask_user_interactions_have_no_context_key(projected):
    """ask 文案只走 question；投影叶不得再带 context。"""
    for name, p in projected.items():
        for leaf in p.get("interactions") or []:
            if leaf.get("kind") == "ask_user":
                assert "context" not in leaf, name


def test_single_agent_text(projected):
    p = projected["single_agent_text"]
    assert p["status"] == "completed"
    assert p["finishReason"] == "end_turn"
    assert p["content"] == "你好，世界！"
    assert p["reasoning"] == "先想一下。好的。"
    assert p["process"] == [
        {"kind": "reasoning", "text": "先想一下。好的。"},
        {"kind": "content", "text": "你好，世界！"},
    ]
    assert p["interactions"] == []
    assert p["cost"]["total"] == 360_000


def test_single_agent_user_interjection_steer_marker(projected):
    # Mid-flight steer: received pins one zero-width marker; injected does not duplicate.
    # Content splits around the marker (pre / post) — causal order, not trailing coalesce.
    p = projected["single_agent_user_interjection_steer"]
    assert [s["kind"] for s in p["process"]] == [
        "reasoning",
        "content",
        "user_interjection",
        "content",
    ]
    assert p["process"][1]["text"] == "你好"
    assert p["process"][2] == {
        "kind": "user_interjection",
        "interjection_id": "inj-steer-1",
    }
    assert p["process"][3]["text"] == "，世界！"
    assert p["userInterjections"] == [
        {
            "interjectionId": "inj-steer-1",
            "content": "改成用中文总结",
            "status": "injected",
            "note": None,
        }
    ]


def test_single_agent_cancelled(projected):
    p = projected["single_agent_cancelled"]
    assert p["status"] == "cancelled"
    assert p["finishReason"] == "cancelled"
    assert p["reasoning"] == "先梳理要点。"
    assert p["content"] == "根据目前信息，建议分三步："
    assert p["cost"]["total"] == 360_000


def test_approval_paused(projected):
    p = projected["approval_paused"]
    assert p["status"] == "paused"
    assert p["finishReason"] is None
    assert p["interactions"] == [
        {
            "kind": "approval",
            "id": "tc1",
            "status": "pending",
            "toolCallId": "tc1",
            "toolName": "code_execute",
            "arguments": {"code": "print(1)"},
        }
    ]


def test_approval_resolved_clears_pending(projected):
    p = projected["approval_resolved_continue"]
    assert p["status"] == "completed"
    assert _pending_gates(p) == []
    assert p["interactions"][0]["status"] == "resolved"
    assert p["content"] == "我需要运行代码。运行结果是 1。"


def test_single_agent_checkpoint(projected):
    parked = projected["single_agent_checkpoint"]
    assert parked["status"] == "paused"
    assert parked["cost"] is None
    assert parked["content"] == "开始前我确认一下方向："
    assert [s["kind"] for s in parked["process"]] == ["reasoning", "content", "checkpoint"]
    assert parked["process"][1]["text"] == "开始前我确认一下方向："


def test_resume_content_continuity_concatenates_across_ask_user(projected):
    """挂起恢复正文续拼：ask_user 前后 content 拼接，不钉 plan_review。"""
    p = projected["resume_content_continuity"]
    assert p["status"] == "completed"
    assert p["content"] == "阶段成果如下。按确认继续交付。"
    assert [s["kind"] for s in p["process"]] == ["content", "checkpoint", "content"]
    assert p["process"][0]["text"] == "阶段成果如下。"
    assert p["process"][2]["text"] == "按确认继续交付。"
    ask = p["interactions"]
    assert len(ask) == 1
    assert ask[0]["kind"] == "ask_user"
    assert ask[0]["status"] == "resolved"
    assert not any(s.get("kind") == "plan_review" for s in p["process"])


def test_resume_content_reset_reinject_rewrites_after_ask_user(projected):
    """G6：ask_user 续跑后 content_reset 丢掉违规版，再重灌 pre_pause + 重写。"""
    p = projected["resume_content_reset_reinject"]
    assert p["status"] == "completed"
    assert p["content"] == "阶段成果如下。\n\n重写后的交付正文。"
    kinds = [s["kind"] for s in p["process"]]
    assert kinds == ["content", "checkpoint", "content"]
    assert p["process"][0]["text"] == "阶段成果如下。"
    assert p["process"][2]["text"] == "阶段成果如下。\n\n重写后的交付正文。"
    assert p["interactions"][0]["kind"] == "ask_user"
    assert p["interactions"][0]["status"] == "resolved"


def test_single_agent_citations(projected):
    p = projected["single_agent_citations"]
    assert p["status"] == "completed"
    assert [s["kind"] for s in p["process"]] == ["reasoning", "tool", "content"]
    # citations ride verbatim (full dicts + optional id/tier), in order.
    assert [c["url"] for c in p["citations"]] == [
        "https://a.example/x",
        "https://www.bjnews.com.cn/detail/1.html",
    ]
    assert p["citations"][0]["url"] == "https://a.example/x"
    assert p["citations"][0]["id"] == "#r1"
    assert p["citations"][1]["tier"] == "media"


def test_projected_turns_omit_team_notes_and_note_wall(projected):
    """便签墙已删：投影不再产出 teamNotes / noteWall（旧 journal 事件跳过）。"""
    for name, p in projected.items():
        assert "teamNotes" not in p, name
        assert "noteWall" not in p, name


def test_process_tool_result_cap_matches_sink():
    """>8KB tool results: sink process timeline and oracle projection must agree.

    Journal persist of ``tool_use_end.result`` now uses the same ``cap_process_result``
    as the process lane (live SSE stays full). Reload folds through ``project_turn``,
    which applies the cap again (idempotent on an already-capped string). Live runtime
    also caps in ``EventSink._accumulate_process`` — the oracle must apply the same
    helper so golden/reload/live stay aligned."""
    from agentcore.conformance.projection import project_turn
    from agentcore.runtime.events import EventSink, tool_use_end, tool_use_start
    from agentcore.runtime.events.journal_config import _PROCESS_RESULT_CAP, cap_process_result

    big = "x" * (_PROCESS_RESULT_CAP + 500)
    expected = cap_process_result(big)
    assert isinstance(expected, str)
    assert len(expected) == _PROCESS_RESULT_CAP + 1  # cap + ellipsis

    sink = EventSink()
    sink.emit(tool_use_start("tc_big", "web_fetch", {"url": "https://example.com"}))
    sink.emit(tool_use_end("tc_big", "web_fetch", success=True, output=big))

    sink_tool = next(s for s in (sink.process_timeline() or []) if s.get("kind") == "tool")
    assert sink_tool["result"] == expected

    # Uncapped wire events (as journaled / reloaded) — oracle must cap on fold.
    events = [
        {
            "type": "tool_use_start",
            "payload": {
                "tool_call_id": "tc_big",
                "tool_name": "web_fetch",
                "arguments": {"url": "https://example.com"},
            },
            "timestamp": "2026-01-01T00:00:00.000Z",
        },
        {
            "type": "tool_use_end",
            "payload": {
                "tool_call_id": "tc_big",
                "tool_name": "web_fetch",
                "status": "success",
                "result": big,
            },
            "timestamp": "2026-01-01T00:00:00.001Z",
        },
    ]
    oracle_tool = next(s for s in project_turn(events)["process"] if s.get("kind") == "tool")
    assert oracle_tool["result"] == expected
    assert oracle_tool["result"] == sink_tool["result"]


def _carrier_consult_events(name: str):
    from agentcore.runtime.events.types import EventType

    _description, builder = VECTORS[name]
    return list(builder()), EventType


def test_carrier_means_consult_smartart_boundary(projected):
    """种子 A：能力边界前置 — 诚实做不到图形 SmartArt + ask 含可交替代与「仍要 Word」。"""
    name = "carrier_means_consult_smartart_boundary"
    p = projected[name]
    assert p["status"] == "paused"
    assert p["finishReason"] == "paused"
    assert p["content"] == (
        "Word 里做不出带框连线的图形 SmartArt 组织架构图；"
        "我这边能交的是文本层级 docx、PPT 连线版，或可折叠交互 HTML。"
    )
    assert [s["kind"] for s in p["process"]] == ["content", "checkpoint"]
    assert p["process"][0]["text"] == p["content"]
    assert p["process"][1] == {"kind": "checkpoint", "checkpoint_id": "cp_carrier_smartart"}
    assert p["interactions"] == [
        {
            "kind": "ask_user",
            "id": "cp_carrier_smartart",
            "status": "pending",
            "question": (
                "组织架构图用哪种可交形态？\n"
                "能力边界前置：图形 SmartArt 做不到；推荐更适合的载体，"
                "仍可坚持 Word 文字版。"
            ),
        }
    ]
    assert "SmartArt" in p["interactions"][0]["question"]

    events, event_type = _carrier_consult_events(name)
    deltas = [
        e.payload.get("delta", "")
        for e in events
        if e.type == event_type.CONTENT_DELTA
    ]
    assert any("SmartArt" in d and ("做不出" in d or "做不到" in d) for d in deltas)
    assert not any(d.strip().startswith("可以") for d in deltas)

    cp = next(e for e in events if e.type == event_type.CHECKPOINT_REQUIRED)
    opts = cp.payload["questions"][0]["options"]
    labels = [o["label"] for o in opts]
    assert any("（推荐）" in o.get("label", "") for o in opts)
    assert any("HTML" in label for label in labels)
    assert any("Word" in label and "仍要" in label for label in labels)
    assert not any("SmartArt" in label and "已" in label for label in labels)


_SENTINEL_UNCOVERED_BASELINE = 7


def _sentinel_sources() -> str:
    """Source of every sentinel module (this one + its topic siblings)."""
    here = Path(__file__).parent
    return "\n".join(
        p.read_text(encoding="utf-8")
        for p in sorted(here.glob("test_conformance_projection*.py"))
    )


def test_sentinel_coverage_ratchet():
    """Keep the hand-verified subset from quietly shrinking as vectors are added.

    A vector is "covered" when its name appears as a quoted literal in a sentinel module
    — the same crude measure an auditor would apply from outside, deliberately, so the
    number can't be inflated by indirection.
    """
    source = _sentinel_sources()
    uncovered = sorted(name for name in VECTORS if f'"{name}"' not in source)
    assert len(uncovered) <= _SENTINEL_UNCOVERED_BASELINE, (
        f"{len(uncovered)} of {len(VECTORS)} vectors have no hand-verified assertion "
        f"(baseline {_SENTINEL_UNCOVERED_BASELINE}). Add one for the new vector, or "
        f"raise the baseline deliberately.\nUncovered: {uncovered}"
    )
    assert len(uncovered) == _SENTINEL_UNCOVERED_BASELINE, (
        f"Coverage improved to {len(uncovered)} uncovered — tighten "
        f"_SENTINEL_UNCOVERED_BASELINE to match (ratchet only goes down)."
    )
