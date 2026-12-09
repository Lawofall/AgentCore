"""Process-lane progressive persistence + attach replay (mid-run refresh)."""

from __future__ import annotations

from agentcore.conversation.store.merge import MESSAGE_STATUS_RUNNING
from agentcore.conversation.store.overlay import (
    complete_process_transcript,
    display_transcript_extra,
    overlay_message_fields,
)
from agentcore.runtime.events import (
    EventSink,
    FinishReason,
    content_delta,
    reasoning_delta,
    tool_use_end,
    tool_use_start,
)
from agentcore.runtime.events.attach_replay import journal_rows_to_sse, synthesize_segment_deltas
from agentcore.runtime.events.stream_checkpointer import CHANNEL_CAPTAIN_CONTENT
from agentcore.runtime.events.types import EventType
from agentcore.runtime.facts import TurnFactLog, current_fact_log
from agentcore.runtime.pipeline.finalize import _journal_entries_for_turn


def test_sink_persists_closed_content_before_tool():
    """tool_use_start closes the open content step → process_content in fact_log."""
    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.emit(content_delta("## 旁白\n先介绍。"))
        sink.emit(tool_use_start("tc1", "web_search", {"query": "x"}))
        kinds = [e["kind"] for e in log.entries()]
        assert "process_content" in kinds
        content_facts = [e for e in log.entries() if e["kind"] == "process_content"]
        assert content_facts[0]["payload"]["text"] == "## 旁白\n先介绍。"
        running = next(e for e in log.entries() if e["kind"] == "process_tool")
        assert running["payload"]["status"] == "running"
        sink.emit(
            tool_use_end("tc1", "web_search", success=True, output="ok")
        )
        kinds2 = [e["kind"] for e in log.entries()]
        assert "process_tool" in kinds2
        tools = [e for e in log.entries() if e["kind"] == "process_tool"]
        assert tools[0]["payload"]["status"] == "running"
        assert tools[-1]["payload"]["status"] == "success"
        assert tools[-1]["payload"]["result"] == "ok"
    finally:
        current_fact_log.reset(token)


def test_finalize_only_appends_turn_end_when_process_already_in_log():
    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.emit(content_delta("旁白"))
        sink.emit(tool_use_start("tc1", "web_search", {"query": "x"}))
        sink.emit(tool_use_end("tc1", "web_search", success=True, output="ok"))
        sink.emit(content_delta("交付"))
        # Surface the journal so _should_persist_journal passes.
        sink.seed_journal(
            [{"type": "tool_use_start", "payload": {"tool_call_id": "tc1"}, "timestamp": "t0"}]
        )
        before = len(log.entries())
        durable = _journal_entries_for_turn(log, sink=sink, finish=FinishReason.END_TURN)
        assert durable is not None
        assert durable[-1]["kind"] == "turn_end"
        # No second full process dump — process_* count did not double.
        process_kinds = [e["kind"] for e in durable if e["kind"].startswith("process_")]
        assert process_kinds.count("process_content") == 2  # 旁白 + 交付 (flushed tail)
        assert process_kinds.count("process_tool") == 2  # running + terminal
        # Flush may add the open trailing content; only turn_end is the finalize-only append.
        assert durable[-1] == {
            "kind": "turn_end",
            "payload": {"finish_reason": "end_turn"},
            "ts": None,
        }
        assert len(durable) >= before + 1
    finally:
        current_fact_log.reset(token)


def test_journal_rows_to_sse_interleaves_process_with_tools():
    """Attach replay: process_content before tool_use_start, not after all DURABLE."""
    rows = [
        {
            "seq": 1,
            "kind": "process_content",
            "payload": {"kind": "content", "text": "旁白"},
            "ts": "t0",
        },
        {
            "seq": 2,
            "kind": "tool_use_start",
            "payload": {"tool_call_id": "t1", "tool_name": "web_search", "arguments": {}},
            "ts": "t1",
        },
        {
            "seq": 3,
            "kind": "tool_use_end",
            "payload": {
                "tool_call_id": "t1",
                "tool_name": "web_search",
                "status": "success",
                "result": "ok",
            },
            "ts": "t2",
        },
        {
            "seq": 4,
            "kind": "process_content",
            "payload": {"kind": "content", "text": "交付"},
            "ts": "t3",
        },
        {
            "seq": 5,
            "kind": "process_tool",
            "payload": {
                "kind": "tool",
                "id": "t1",
                "tool_name": "web_search",
                "status": "success",
                "result": "ok",
            },
            "ts": "t4",
        },
    ]
    events = journal_rows_to_sse(rows)
    types = [e.type for e in events]
    assert types == [
        EventType.CONTENT_DELTA,
        EventType.TOOL_USE_START,
        EventType.TOOL_USE_END,
        EventType.CONTENT_DELTA,
    ]
    assert events[0].payload["delta"] == "旁白"
    assert events[0].seq == 1
    assert events[3].payload["delta"] == "交付"


def test_synthesize_skips_captain_when_journal_has_process():
    events = synthesize_segment_deltas(
        by_channel={CHANNEL_CAPTAIN_CONTENT: "FROM_SEGMENT"},
        agent_run_ids={},
        covered_run_ids=set(),
        skip_captain_content=True,
    )
    assert events == []


def test_overlay_skips_captain_content_when_process_present():
    content, reasoning = overlay_message_fields(
        content="",
        reasoning_content=None,
        segments=[{"channel": CHANNEL_CAPTAIN_CONTENT, "text": "旁白不该进 content"}],
        usage={"status": MESSAGE_STATUS_RUNNING},
        skip_captain_content=True,
    )
    assert content == ""
    # Without skip, narration would pour in:
    content2, _ = overlay_message_fields(
        content="",
        reasoning_content=None,
        segments=[{"channel": CHANNEL_CAPTAIN_CONTENT, "text": "旁白不该进 content"}],
        usage={"status": MESSAGE_STATUS_RUNNING},
        skip_captain_content=False,
    )
    assert content2 == "旁白不该进 content"


def test_complete_process_transcript_appends_deliverable_after_tools():
    process = [
        {"kind": "content", "text": "三份核查都已交回。现在我核对条文原文。"},
        {"kind": "tool", "id": "t1", "tool_name": "web_search", "status": "success"},
    ]
    extra = "三份核查都已交回。现在我核对条文原文。\n\n正式备忘录已写好。"
    out = complete_process_transcript(process, extra)
    assert out is not None
    assert out[-1] == {"kind": "content", "text": "正式备忘录已写好。"}
    assert out[1]["id"] == "t1"


def test_complete_process_transcript_extends_open_tail():
    process = [{"kind": "content", "text": "现在落"}]
    out = complete_process_transcript(process, "现在落正式备忘录。")
    assert out == [{"kind": "content", "text": "现在落正式备忘录。"}]


def test_display_transcript_extra_prefers_in_flight_channel():
    extra = display_transcript_extra(
        content="旧终稿",
        segments=[{"channel": CHANNEL_CAPTAIN_CONTENT, "text": "开放中"}],
        usage={"status": MESSAGE_STATUS_RUNNING},
    )
    assert extra == "开放中"


def test_seed_process_skips_rewriting_on_flush():
    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.seed_process([{"kind": "content", "text": "pre"}])
        sink.emit(reasoning_delta("post"))
        sink.flush_process_to_journal()
        kinds = [e["kind"] for e in log.entries()]
        # Seeded content not re-appended; only live reasoning.
        assert kinds == ["process_reasoning"]
        assert log.entries()[0]["payload"]["text"] == "post"
    finally:
        current_fact_log.reset(token)


def test_content_reset_does_not_journal_discarded_open_content():
    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        from agentcore.runtime.events import content_reset

        sink.emit(content_delta("将被丢弃"))
        # Still open — not persisted yet.
        assert log.entries() == []
        sink.emit(content_reset("finish_guard"))
        sink.flush_process_to_journal()
        assert log.entries() == []
    finally:
        current_fact_log.reset(token)


def test_process_content_journals_before_tool_use_start():
    """Emit order: closed process_* must precede the DURABLE that closed it."""
    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.emit(content_delta("## 旁白"))
        sink.emit(tool_use_start("tc1", "web_search", {"query": "x"}))
        kinds = [e["kind"] for e in log.entries()]
        assert kinds.index("process_content") < kinds.index("tool_use_start")
    finally:
        current_fact_log.reset(token)


def test_structured_journal_skips_segment_narration_fallback():
    """Ratchet: structured turns must not stitch 旁白 from captain:content segments."""
    from agentcore.runtime.events.attach_replay import (
        journal_is_structured,
        synthesize_segment_deltas,
    )

    rows = [
        {
            "seq": 1,
            "kind": "tool_use_start",
            "payload": {"tool_call_id": "t1", "tool_name": "web_search", "arguments": {}},
            "ts": "t0",
        }
    ]
    assert journal_is_structured(rows)
    # No process_* yet (legacy / pre-boundary) — still must not pour segments.
    events = synthesize_segment_deltas(
        by_channel={CHANNEL_CAPTAIN_CONTENT: "旁白不应从 segment 拼回"},
        agent_run_ids={},
        covered_run_ids=set(),
        skip_captain_content=True,
    )
    assert events == []


def test_prose_only_journal_keeps_segment_accelerate():
    from agentcore.runtime.events.attach_replay import journal_is_structured

    rows = [
        {"seq": 1, "kind": "turn_started", "payload": {"user_message": "hi"}, "ts": None},
    ]
    assert not journal_is_structured(rows)


_WEB_SEARCH_DISPLAY = {
    "query": "LV诉茉莉奶白商标侵权",
    "results": [
        {
            "title": "一审判决",
            "url": "https://example.com/lv",
            "snippet": "赔偿相关报道",
            "site": "example.com",
        }
    ],
}


def test_flush_while_tool_running_then_end_journals_terminal_display():
    """Running tool is journaled for mid-run refresh; tool_use_end last-wins on fold."""
    from agentcore.runtime.journal.fold import runs_from_entries

    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.emit(
            tool_use_start(
                "tc1", "web_search", {"query": "LV诉茉莉奶白商标侵权"}
            )
        )
        sink.flush_process_to_journal()
        running = [e for e in log.entries() if e["kind"] == "process_tool"]
        assert len(running) == 1
        assert running[0]["payload"]["status"] == "running"

        sink.emit(
            tool_use_end(
                "tc1",
                "web_search",
                success=True,
                output='{"query":"LV诉茉莉奶白商标侵权","results":[…]}',
                display=_WEB_SEARCH_DISPLAY,
            )
        )
        tool_facts = [e for e in log.entries() if e["kind"] == "process_tool"]
        assert tool_facts[-1]["payload"]["status"] == "success"
        assert tool_facts[-1]["payload"]["display"] == _WEB_SEARCH_DISPLAY

        runs = runs_from_entries(log.entries())
        assert runs is not None
        tools = [s for s in (runs.get("process") or []) if s.get("kind") == "tool"]
        assert len(tools) == 1
        assert tools[0]["status"] == "success"
        assert tools[0]["display"] == _WEB_SEARCH_DISPLAY
        assert tools[0]["result"]
    finally:
        current_fact_log.reset(token)


def test_tool_end_compensates_stale_running_process_tool():
    """If a running tool was already journaled (pre-fix / seed skip), end rewrites cold.

    Appends a terminal ``process_tool``; ``runs_from_entries`` last-wins by tool id
    so reload sees success+display, not the stale running row.
    """
    from agentcore.runtime.events.process_persist import schedule_process_step
    from agentcore.runtime.journal.fold import runs_from_entries

    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.emit(
            tool_use_start(
                "tc1", "web_search", {"query": "LV诉茉莉奶白商标侵权"}
            )
        )
        # Simulate the pre-fix bug: running tool already in the journal + cursor past it.
        running = dict(sink.raw_process()[0])
        assert running["status"] == "running"
        schedule_process_step(running)
        sink._process_cursor.seed_captain(1)

        sink.emit(
            tool_use_end(
                "tc1",
                "web_search",
                success=True,
                output="ok",
                display=_WEB_SEARCH_DISPLAY,
            )
        )
        tool_facts = [e for e in log.entries() if e["kind"] == "process_tool"]
        assert tool_facts[-1]["payload"]["status"] == "success"
        assert tool_facts[-1]["payload"]["display"] == _WEB_SEARCH_DISPLAY
        assert any(e["payload"]["status"] == "running" for e in tool_facts)

        runs = runs_from_entries(log.entries())
        assert runs is not None
        tools = [s for s in (runs.get("process") or []) if s.get("kind") == "tool"]
        assert len(tools) == 1
        assert tools[0]["status"] == "success"
        assert tools[0]["display"] == _WEB_SEARCH_DISPLAY
    finally:
        current_fact_log.reset(token)


def test_persist_required_marker_after_open_tool_still_journals_checkpoint():
    """SUSPEND ask_user leaves a running tool; pause marker must still land in process_*."""
    from agentcore.runtime.events.types import EventType
    from agentcore.runtime.journal.fold import runs_from_entries

    log = TurnFactLog()
    token = current_fact_log.set(log)
    sink = EventSink()
    try:
        sink.emit(content_delta("问之前"))
        sink.emit(tool_use_start("tc1", "ask_user", {"message": "继续吗?"}))
        sink.persist_required_marker(
            EventType.CHECKPOINT_REQUIRED, {"checkpoint_id": "cp1"}
        )
        sink.flush_process_to_journal()

        runs = runs_from_entries(log.entries())
        assert runs is not None
        kinds = [s["kind"] for s in (runs.get("process") or [])]
        assert kinds == ["content", "checkpoint"]
        assert "process_checkpoint" in [e["kind"] for e in log.entries()]
    finally:
        current_fact_log.reset(token)


def test_settlement_fact_log_phantom_no_longer_duplicates_trailing_process_content():
    """Regression: D8 cold-resume phantom in fact_log + finalize enumerate ⇒ dup PC.

    Mimic drift (inherited resolved already in log; re-emit must not append again),
    flush open captain content, then enumerate like ``persist_turn_journal``. With the
    root fix, fact_log stays aligned so enumerate only adds ``turn_end`` after one PC.
    """
    from agentcore.runtime.facts import Fact, record_turn_fact
    from agentcore.runtime.journal.writer import TurnJournalWriter, current_journal_writer
    from agentcore.runtime.settlement import seed_settlement_dedupe_from_entries

    resolved = {
        "kind": "checkpoint_resolved",
        "payload": {"checkpoint_id": "ck1", "decision": "continue", "note": ""},
        "ts": "t3",
    }
    inherited = [
        {"kind": "turn_started", "payload": {}, "ts": "t0"},
        {"kind": "checkpoint_required", "payload": {"checkpoint_id": "ck1"}, "ts": "t1"},
        {"kind": "turn_paused", "payload": {}, "ts": "t2"},
        resolved,
    ]
    log = TurnFactLog(inherited_entries=inherited)
    writer = TurnJournalWriter(turn_id="m1", conversation_id="c1", trace_id=None)
    seed_settlement_dedupe_from_entries(writer, inherited)
    sink = EventSink()
    # Structural process gate (team marker) so finalize persists journal.
    sink.seed_process([{"kind": "team", "execution_id": "e1"}])

    fl = current_fact_log.set(log)
    wt = current_journal_writer.set(writer)
    try:
        # Recover-path leftover re-emit must not phantom the log.
        record_turn_fact(
            Fact(
                kind="checkpoint_resolved",
                payload=dict(resolved["payload"]),
                ts=resolved["ts"],
            )
        )
        assert sum(1 for e in log.entries() if e.get("kind") == "checkpoint_resolved") == 1

        closing = "团队已全部收束。\n\n**本轮完成**\n说明：落盘完成。"
        sink.emit(content_delta(closing))
        sink.seed_journal(
            [{"type": "run_completed", "payload": {"run_id": "cap"}, "timestamp": "t"}]
        )
        durable = _journal_entries_for_turn(log, sink=sink, finish=FinishReason.END_TURN)
        assert durable is not None
        pcs = [e for e in durable if e.get("kind") == "process_content"]
        assert len(pcs) == 1
        assert pcs[0]["payload"]["text"] == closing
        assert durable[-1]["kind"] == "turn_end"

        # Enumerate seqs like persist_turn_journal: one PC index, then turn_end.
        kinds_by_seq = [e["kind"] for e in durable]
        assert kinds_by_seq.count("process_content") == 1
    finally:
        current_journal_writer.reset(wt)
        current_fact_log.reset(fl)
