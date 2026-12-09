"""Transcript salvage helpers for interrupted / failed single-agent turns."""

from __future__ import annotations

from agentcore.llm.provider.protocol import LLMMessage, ToolCall, llm_content_text


def freeze_partial_transcript(messages: list[LLMMessage]) -> list[LLMMessage]:
    """Return a copy safe to resume from: drop a trailing unfinished tool call."""
    out = list(messages)
    if not out:
        return out
    last = out[-1]
    if last.role == "assistant" and last.tool_calls:
        out.pop()
    return out


def content_from_transcript(messages: list[LLMMessage]) -> str:
    """Best-effort draft body from the last assistant message with text."""
    for msg in reversed(messages):
        text = llm_content_text(msg.content)
        if msg.role == "assistant" and text.strip():
            return text
    return ""


def unmatched_trailing_tool_calls(messages: list[LLMMessage]) -> list[ToolCall]:
    """Tool calls on the last assistant message that still lack a tool result."""
    last_asst_idx = -1
    for i, message in enumerate(messages):
        if message.role == "assistant" and message.tool_calls:
            last_asst_idx = i
    if last_asst_idx < 0:
        return []
    assistant = messages[last_asst_idx]
    seen: set[str] = set()
    for message in messages[last_asst_idx + 1 :]:
        if message.role == "tool":
            tcid = (message.tool_call_id or "").strip()
            if tcid:
                seen.add(tcid)
            continue
        if message.role in ("assistant", "user", "system"):
            return []
    calls = assistant.tool_calls or []
    return [tc for tc in calls if (tc.id or "").strip() not in seen]
