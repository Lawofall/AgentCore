"""Admin replay projection — turn_journal → spans + (projected, payload) pair."""

from __future__ import annotations

from agentcore.api.routes.admin._shared import _project_spans, fold_replay_journal


def test_spans_project_plain_tool_journal():
    """A plain single-agent journal still yields its llm/tool spans."""
    entries = [
        {
            "kind": "llm_call",
            "payload": {
                "run_id": "r1",
                "round_idx": 0,
                "finish_reason": "tool_calls",
                "usage": {"input": 1, "output": 2},
            },
            "ts": None,
        },
        {
            "kind": "tool_call",
            "payload": {
                "run_id": "r1",
                "name": "read_file",
                "arguments": "{}",
                "result": "x",
                "success": True,
            },
            "ts": None,
        },
    ]
    spans = _project_spans(entries)
    assert len(spans) == 2
    assert spans[0].kind == "llm"
    assert spans[1].kind == "tool"
    assert spans[1].name == "read_file"


def test_spans_empty_entries():
    assert _project_spans([]) == []


def test_fold_replay_journal_process_only_keeps_display_without_inventing_events():
    """Single-agent process_* lives on runs_from_entries.process — do not synthesize events."""
    entries = [
        {"kind": "turn_started", "payload": {"user_message": "find x"}, "ts": None},
        {
            "kind": "process_tool",
            "payload": {
                "kind": "tool",
                "id": "c1",
                "tool_name": "web_search",
                "result": "r",
                "status": "success",
            },
            "ts": None,
        },
        {"kind": "turn_end", "payload": {"finish_reason": "end_turn"}, "ts": None},
    ]
    projected, display = fold_replay_journal(entries)
    assert projected is None
    assert display is not None
    assert display.events == []
    assert display.process is not None
    assert display.process[0]["tool_name"] == "web_search"


def test_fold_replay_journal_empty_for_no_payload():
    """A journal with nothing replayable → both halves None (no empty shell)."""
    assert fold_replay_journal([]) == (None, None)
