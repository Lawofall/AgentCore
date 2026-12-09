"""Independent prepare/assemble IO overlaps instead of queueing."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path

import pytest

from agentcore.memory.rules_injection import TurnRuleView
from agentcore.runtime.context import WorkspaceGitFact
from agentcore.runtime.events import EventSink
from agentcore.runtime.pipeline.assemble import assemble_ceo_turn
from agentcore.runtime.pipeline.prepare import PreparedTurn, prepare_fresh_turn
from agentcore.tools.mcp.wire import McpDiscoverResult
from agentcore.tools.protocol import ToolContext
from agentcore.tools.registry import ToolRegistry
from agentcore.tools.sandbox.subprocess import SubprocessSandbox
from agentcore.workspace.server import ServerWorkspace
from tests.llm_helpers import make_turn_profiles

pytestmark = pytest.mark.anyio

_DELAY = 0.04


class _AfterWave(Exception):
    pass


class _CapturedAssemble(Exception):
    def __init__(self, kwargs: dict) -> None:
        super().__init__("captured")
        self.kwargs = kwargs


def _cloud(tmp_path: Path) -> ServerWorkspace:
    return ServerWorkspace(root=tmp_path, sandbox=SubprocessSandbox())


def _sleeper(name: str, starts: dict, ends: dict, result):
    async def _run(*_a, **_k):
        starts[name] = time.monotonic()
        await asyncio.sleep(_DELAY)
        ends[name] = time.monotonic()
        return result

    return _run


async def test_assemble_cancels_conversation_edits_when_toolset_raises(
    monkeypatch, tmp_path
):
    cancelled = asyncio.Event()

    async def _hang(*_a, **_k):
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            cancelled.set()
            raise
        return []

    monkeypatch.setattr(
        "agentcore.runtime.pipeline.assemble.load_conversation_edits", _hang
    )

    def _fake_assemble(**kwargs):
        raise _CapturedAssemble(kwargs)

    monkeypatch.setattr(
        "agentcore.runtime.pipeline.run._assemble_ceo_toolset",
        _fake_assemble,
    )

    backend = _cloud(tmp_path)
    prepared = PreparedTurn(
        llm=object(),
        system_prompt="",
        workspace_facts="",
        worker_base_prompt="",
        worker_envelope="",
        worker_tools=ToolRegistry(),
        skill_registry=object(),
        base_tool_context=ToolContext.create(
            execution_id="e",
            run_id="r",
            agent_id="a",
            backend=backend,
            user_id="u",
            conversation_id="c",
        ),
        attachment_context="",
        user_message="你好",
        native_image_parts=[],
        bound_execution_id="e",
        execution_id_token=object(),
        mcp_discover=McpDiscoverResult(),
        member_turn=False,
    )
    with pytest.raises(_CapturedAssemble):
        await assemble_ceo_turn(
            prepared=prepared,
            conversation_id="c",
            user_message="你好",
            history=[],
            sink=EventSink(),
            backend=backend,
            folder_id="folder-1",
            approvals_enabled=True,
            permission_axes=None,
            profiles=make_turn_profiles(),
            captain_run_id="cap",
            message_id="m",
            session_saver=None,
            session_loader=None,
            suspension_saver=None,
            suspension_deleter=None,
            x_client_platform="desktop",
        )
    assert cancelled.is_set()
