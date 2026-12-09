"""Presentation delivery-format dual-gate + structured resume wire."""

from pathlib import Path

import pytest

from agentcore.llm.provider.protocol import LLMMessage
from agentcore.runtime.events import EventSink
from agentcore.runtime.facts import FactKind, TurnFactLog, TurnPausedFact, current_fact_log
from agentcore.runtime.suspension import captain_transcript
from agentcore.tools.builtin.ask_user import AskUserTool
from agentcore.tools.protocol import ToolContext
from agentcore.tools.sandbox.subprocess import SubprocessSandbox
from agentcore.workspace.server import ServerWorkspace


def _cache_miss(cid: str) -> bool:
    from agentcore.runtime.runs import presentation_format as pf

    with pf._lock:
        return cid not in pf._LEDGER


def _ask_ctx() -> ToolContext:
    return ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="a",
        backend=ServerWorkspace(root=Path("."), sandbox=SubprocessSandbox()),
        user_id="u",
        conversation_id="c-format",
    )


def _ask_tool() -> AskUserTool:
    async def _save(_frame) -> None:
        return None

    async def _drop(_mid: str) -> None:
        return None

    return AskUserTool(
        sink=EventSink(),
        conversation_id="c-format",
        timeout_seconds=1.0,
        message_id="m1",
        suspension_saver=_save,
        suspension_deleter=_drop,
        captain_run_id="cap",
        base_system_prompt="sys",
        user_message="做一份 PPT",
    )


@pytest.mark.asyncio
async def test_ask_user_presentation_without_format_options_still_succeeds():
    """引擎不因文案像演讲而强制 format_options；缺省放行。"""
    tool = _ask_tool()
    token = captain_transcript.set(
        [LLMMessage(role="user", content="做一份产品发布 PPT")]
    )
    try:
        res = await tool.execute(
            {
                "questions": [
                    {
                        "prompt": "时长",
                        "options": ["10 分钟", "20 分钟"],
                        "default": "10 分钟",
                    }
                ],
            },
            _ask_ctx(),
        )
    finally:
        captain_transcript.reset(token)
    assert res.success is True


@pytest.mark.asyncio
async def test_ask_user_presentation_with_format_options_succeeds():
    tool = _ask_tool()
    token = captain_transcript.set(
        [LLMMessage(role="user", content="做一份产品发布 PPT")]
    )
    try:
        res = await tool.execute(
            {
                "format_options": [
                    {"label": "PowerPoint（.pptx）— 有 code_execute 时推荐"},
                    {"label": "Marp Markdown 幻灯片 — 无代码执行时推荐"},
                    {"label": "仅讲稿大纲"},
                ],
                "questions": [
                    {
                        "prompt": "时长",
                        "options": ["10 分钟", "20 分钟"],
                        "default": "10 分钟",
                    }
                ],
            },
            _ask_ctx(),
        )
    finally:
        captain_transcript.reset(token)
    assert res.success is True
