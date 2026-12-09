"""Read-path stream_state overlay for in-flight turns (流式回复持久化 §3.3).

终态事实 > stream_state > 无. Criterion = ``usage.status`` (not ``messages.finish_reason``).
Paused rows keep pause-snapshot columns — never overwritten by possibly-stale segments.
"""

from __future__ import annotations

from typing import Any

from agentcore.conversation.store.merge import (
    MESSAGE_STATUS_RUNNING,
    pick_monotonic_content,
)
from agentcore.runtime.events.stream_checkpointer import (
    CHANNEL_CAPTAIN_CONTENT,
    CHANNEL_CAPTAIN_REASONING,
)


def should_overlay_stream_state(usage: dict[str, Any] | None) -> bool:
    """True when GET messages/recovery may fill fields from ``turn_stream_state``."""
    if not usage:
        return False
    if usage.get("paused"):
        return False
    return usage.get("status") == MESSAGE_STATUS_RUNNING


def segments_by_channel(segments: list[dict[str, Any]]) -> dict[str, str]:
    return {
        str(s["channel"]): str(s.get("text") or "")
        for s in segments
        if s.get("channel")
    }


def complete_process_transcript(
    process: list[dict[str, Any]] | None,
    extra_text: str | None,
) -> list[dict[str, Any]] | None:
    """Fold leftover user-visible prose into the display block list.

    Already-journaled ``content`` steps are consumed as a prefix of ``extra_text``.
    Remainder extends a trailing open content step, or appends a new one (before
    the first ``team`` marker when the lane has no content yet). Same reference
    when nothing changes. ``extra_text`` is captain ``turn_stream_state`` (in-flight)
    or ``messages.content`` (deliverable projection) — the bubble reads ``process``.
    """
    text = extra_text or ""
    if not text:
        return process
    steps = list(process) if process else []
    if any(
        s.get("kind") == "content" and (s.get("text") or "") == text for s in steps
    ):
        return process
    remaining = text
    last_was_consumed = False
    for i, step in enumerate(steps):
        if step.get("kind") != "content":
            continue
        block = str(step.get("text") or "")
        if not block or not remaining.startswith(block):
            continue
        remaining = remaining[len(block) :]
        if remaining.startswith("\n\n"):
            remaining = remaining[2:]
        elif remaining.startswith("\n"):
            remaining = remaining[1:]
        if i == len(steps) - 1:
            last_was_consumed = True
        if not remaining:
            return process
    if not remaining:
        return process
    if last_was_consumed:
        last = steps[-1]
        prev = str(last.get("text") or "")
        return [*steps[:-1], {**last, "text": prev + remaining}]
    if not any(s.get("kind") == "content" for s in steps):
        marker = {"kind": "content", "text": remaining}
        for i, step in enumerate(steps):
            if step.get("kind") == "team":
                return [*steps[:i], marker, *steps[i:]]
        return [*steps, marker]
    return [*steps, {"kind": "content", "text": remaining}]


def display_transcript_extra(
    *,
    content: str | None,
    segments: list[dict[str, Any]],
    usage: dict[str, Any] | None,
) -> str | None:
    """In-flight captain channel, else stored deliverable — never both."""
    if should_overlay_stream_state(usage) and segments:
        cap = segments_by_channel(segments).get(CHANNEL_CAPTAIN_CONTENT)
        if cap:
            return cap
    text = content or ""
    return text or None


def overlay_message_fields(
    *,
    content: str | None,
    reasoning_content: str | None,
    segments: list[dict[str, Any]],
    usage: dict[str, Any] | None,
    skip_captain_content: bool = False,
) -> tuple[str | None, str | None]:
    """Return ``(content, reasoning)`` after applying captain channel overlays.

    ``skip_captain_content``: do not pour captain:content into the LLM projection
    column. Display remainder is ``complete_process_transcript`` (process lane).
    Prose-only turns keep the segment accelerate / salvage path on this column.
    """
    if not should_overlay_stream_state(usage) or not segments:
        return content, reasoning_content
    by_ch = segments_by_channel(segments)
    cap_content = by_ch.get(CHANNEL_CAPTAIN_CONTENT)
    cap_reasoning = by_ch.get(CHANNEL_CAPTAIN_REASONING)
    out_content = content
    out_reasoning = reasoning_content
    if cap_content and not skip_captain_content:
        out_content = pick_monotonic_content(content, cap_content)
    if cap_reasoning:
        out_reasoning = pick_monotonic_content(reasoning_content, cap_reasoning)
    return out_content, out_reasoning


def overlay_runs_with_segments(
    runs: dict[str, Any] | None,
    segments: list[dict[str, Any]],
    *,
    usage: dict[str, Any] | None,
    agent_run_ids: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    """Single-agent mode has no worker run channels; return ``runs`` unchanged."""
    del segments, usage, agent_run_ids
    return runs
