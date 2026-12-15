"""Tests for context assembly, stateless ReAct engine, AgentRunHub, tools, and AgentRunner."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from agentcore.agents.context import (
    ROSTER_DETAIL_TOP_N,
    build_agent_system_prompt,
    history_messages_to_llm,
)
from agentcore.agents.files import AgentFileStore
from agentcore.agents.hub import AgentRunHub
from agentcore.agents.runner import AgentRunner, ResolvedAgentLLM
from agentcore.agents.service import AgentService
from agentcore.db.base import async_session_factory
from agentcore.db.models import Agent, AgentMessage
from agentcore.llm.provider.protocol import (
    LLMChunk,
    LLMRequest,
    LLMResponse,
    TokenUsage,
    ToolCallDelta,
)
from agentcore.realtime.events import EventPublisher


class _FakePublisher(EventPublisher):
    def __init__(self) -> None:
        self.events: list[tuple[list[str], dict[str, Any]]] = []

    async def publish(self, user_ids, event) -> None:  # noqa: ANN001
        self.events.append((list(user_ids), dict(event)))


class _ScriptedLLMProvider:
    """Mock LLMProvider yielding scripted chunk sequences per call."""

    def __init__(self, turns: list[list[LLMChunk]] | Any) -> None:
        self._turns = turns
        self.requests: list[LLMRequest] = []
        self._call_idx = 0

    async def complete(self, request: LLMRequest) -> LLMResponse:  # pragma: no cover
        raise NotImplementedError

    async def stream(self, request: LLMRequest) -> AsyncIterator[LLMChunk]:
        self.requests.append(request)
        if callable(self._turns):
            chunks = self._turns(self._call_idx, request)
        else:
            chunks = self._turns[min(self._call_idx, len(self._turns) - 1)]
        self._call_idx += 1
        for chunk in chunks:
            await asyncio.sleep(0)
            yield chunk


def _tool_call_chunks(call_id: str, name: str, args: dict[str, Any]) -> list[LLMChunk]:
    return [
        LLMChunk(
            delta_tool_calls=[
                ToolCallDelta(
                    index=0,
                    id=call_id,
                    function_name=name,
                    arguments_delta=json.dumps(args, ensure_ascii=False),
                )
            ],
            usage=TokenUsage(input_tokens=20, output_tokens=10),
        )
    ]


def _text_chunks(text: str, *, reasoning: str | None = None) -> list[LLMChunk]:
    out: list[LLMChunk] = []
    if reasoning:
        out.append(LLMChunk(delta_reasoning=reasoning))
    out.append(
        LLMChunk(
            delta_content=text,
            usage=TokenUsage(input_tokens=30, output_tokens=15),
        )
    )
    return out


def test_build_agent_system_prompt_tiers_and_steady_prefix(tmp_path: Path) -> None:
    uid = "u_ctx"
    fs = AgentFileStore(base_dir=tmp_path)
    fs.write_shared_md(uid, "偏好：简洁直接，中文回复。")

    now = datetime.now(UTC)
    master = Agent(id="m1", user_id=uid, name="主 Agent", is_master=True, updated_at=now)
    roster: list[Agent] = []
    for i in range(ROSTER_DETAIL_TOP_N + 3):
        ag = Agent(
            id=f"ag_{i:02d}",
            user_id=uid,
            name=f"任务{i:02d}",
            is_master=False,
            has_unread=(i == 0),
            updated_at=now - timedelta(minutes=i * 5),
        )
        fs.ensure_agent_layout(uid, ag.id, name=ag.name, initial_md=f"# {ag.name}\n\n关键摘要-{i:02d}")
        roster.append(ag)

    master_prompt = build_agent_system_prompt(
        user_id=uid,
        agent=master,
        file_store=fs,
        roster_agents=roster,
        live_states={"ag_00": "running"},
        workspace_dir=(tmp_path / "ws").as_posix(),
        now=now,
    )
    assert "<shared_memory>" in master_prompt
    assert "偏好：简洁直接" in master_prompt
    assert "<skills>" not in master_prompt
    assert "<master_role>" in master_prompt
    assert "状态:running [未读]" in master_prompt
    assert "关键摘要-00" in master_prompt
    # Beyond Top 20 should omit archive preview
    assert "任务22" in master_prompt
    assert "关键摘要-22" not in master_prompt

    # Regular agent has same steady prefix (SHARED.md) but no <agent_roster>
    sub_prompt = build_agent_system_prompt(
        user_id=uid,
        agent=roster[0],
        file_store=fs,
        workspace_dir=(tmp_path / "ws").as_posix(),
        now=now,
    )
    assert "<shared_memory>" in sub_prompt
    assert "<skills>" not in sub_prompt
    assert "<agent_scope>" in sub_prompt
    assert "<agent_roster>" not in sub_prompt
    assert "<runtime_env>" in master_prompt
    assert "当前日期：" in master_prompt
    assert "运行环境：" in master_prompt
    assert master_prompt.split("<master_role>")[0] == sub_prompt.split("<agent_scope>")[0]

    # Omitting projections suppresses individual <runtime_env> lines (or whole block)
    omitted_prompt = build_agent_system_prompt(
        user_id=uid,
        agent=roster[0],
        file_store=fs,
        workspace_dir=(tmp_path / "ws").as_posix(),
        omitted_projections=("runtime_date", "interpreters"),
        now=now,
    )
    assert "当前日期：" not in omitted_prompt
    assert "本机工具链：" not in omitted_prompt
    assert "运行环境：" in omitted_prompt

    empty_env_prompt = build_agent_system_prompt(
        user_id=uid,
        agent=roster[0],
        file_store=fs,
        workspace_dir=(tmp_path / "ws").as_posix(),
        omitted_projections=("runtime_date", "system", "interpreters", "git"),
        now=now,
    )
    assert "<runtime_env>" not in empty_env_prompt


def test_history_messages_to_llm_multimodal_images(tmp_path: Path) -> None:
    img = tmp_path / "shot.png"
    img.write_bytes(b"\x89PNG\r\n\x1a\nfakebytes")
    msg = AgentMessage(
        id="m1",
        agent_id="a1",
        role="user",
        source="user",
        status="completed",
        content="帮我看这张图",
        attachments=[{"name": "shot.png", "path": str(img), "mime_type": "image/png"}],
    )
    llm_msgs = history_messages_to_llm([msg])
    assert len(llm_msgs) == 1
    assert isinstance(llm_msgs[0].content, list)
    assert llm_msgs[0].content[0]["type"] == "text"
    assert llm_msgs[0].content[1]["type"] == "image_url"
    assert llm_msgs[0].content[1]["image_url"]["url"].startswith("data:image/png;base64,")


@pytest.mark.asyncio
async def test_runner_streaming_workspace_write_and_fifo_queue(tmp_path: Path) -> None:
    uid = str(uuid4())
    fs = AgentFileStore(base_dir=tmp_path / "home")
    ws = tmp_path / "workspace"
    ws.mkdir()
    hub = AgentRunHub()
    pub = _FakePublisher()

    provider = _ScriptedLLMProvider(
        [
            # Turn 1, step 1: write inside workspace (auto-approved)
            _tool_call_chunks("c1", "write_file", {"path": "notes/hello.txt", "content": "你好 AgentCore"}),
            # Turn 1, step 2: final answer
            _text_chunks("已写入 notes/hello.txt。", reasoning="先落盘再回复"),
            # Turn 2: simple answer
            _text_chunks("第二条排队消息已处理。"),
        ]
    )

    async def _resolver(_session, _uid, _agent) -> ResolvedAgentLLM:
        return ResolvedAgentLLM(provider=provider, model="mock-model", owns_provider=False)

    runner = AgentRunner(
        session_factory=async_session_factory,
        file_store=fs,
        hub=hub,
        publisher=pub,
        provider_resolver=_resolver,
        workspace_dir=ws,
    )

    async with async_session_factory() as session:
        svc = AgentService(session, file_store=fs, publisher=pub)
        ag = await svc.create_agent(uid, name="写文档测试")

    try:
        # Attach stream before enqueue to verify race-free 8-event contract
        stream = hub.open_stream(ag.id)
        await runner.enqueue_turn(uid, ag.id, "帮我写个 hello.txt")
        events = [ev async for ev in stream]

        types = [e["type"] for e in events]
        assert types[0] == "turn_start"
        assert "tool_start" in types
        assert "tool_end" in types
        assert "reasoning_delta" in types
        assert "content_delta" in types
        assert types[-1] == "turn_end"
        assert (ws / "notes" / "hello.txt").read_text(encoding="utf-8") == "你好 AgentCore"

        # Enqueue turn 2 and verify completion & persistence
        stream2 = hub.open_stream(ag.id)
        await runner.enqueue_turn(uid, ag.id, "再确认一下")
        events2 = [ev async for ev in stream2]
        assert events2[-1]["type"] == "turn_end"

        async with async_session_factory() as session:
            svc = AgentService(session, file_store=fs, publisher=pub)
            msgs = await svc.messages.list_for_agent(ag.id)
            assert [m.role for m in msgs] == ["user", "assistant", "user", "assistant"]
            assert msgs[1].status == "completed"
            assert msgs[1].reasoning == "先落盘再回复"
            assert len(msgs[1].tool_steps) == 1
            assert msgs[3].content == "第二条排队消息已处理。"
    finally:
        hub.reset_for_tests()
        async with async_session_factory() as session:
            await AgentService(session, file_store=fs, publisher=pub).agents.soft_delete_all_for_user(uid)


@pytest.mark.asyncio
async def test_runner_approval_live_resume_and_post_restart_continue(tmp_path: Path) -> None:
    uid = str(uuid4())
    fs = AgentFileStore(base_dir=tmp_path / "home")
    ws = tmp_path / "workspace"
    ws.mkdir()
    outside = tmp_path / "outside" / "secret.txt"
    hub = AgentRunHub()
    pub = _FakePublisher()

    provider = _ScriptedLLMProvider(
        [
            # Writing outside workspace triggers waiting_user approval
            _tool_call_chunks("c_out", "write_file", {"path": str(outside), "content": "approved!"}),
            _text_chunks("已按审批写入外部文件。"),
            # Continuation turn after simulated restart
            _text_chunks("已收到续跑指示，继续完成。"),
        ]
    )

    async def _resolver(_session, _uid, _agent) -> ResolvedAgentLLM:
        return ResolvedAgentLLM(provider=provider, model="mock-model", owns_provider=False)

    runner = AgentRunner(
        session_factory=async_session_factory,
        file_store=fs,
        hub=hub,
        publisher=pub,
        provider_resolver=_resolver,
        workspace_dir=ws,
    )

    async with async_session_factory() as session:
        svc = AgentService(session, file_store=fs, publisher=pub)
        ag = await svc.create_agent(uid, name="审批测试")

    try:
        stream = hub.open_stream(ag.id)
        await runner.enqueue_turn(uid, ag.id, "写到外部目录")

        seen_interaction_id: str | None = None
        events: list[dict[str, Any]] = []
        async for ev in stream:
            events.append(ev)
            if ev["type"] == "interaction_required":
                seen_interaction_id = ev["interaction_id"]
                assert ev["kind"] == "approval"
                assert hub.get_state(ag.id) == "waiting_user"
                # Live wake
                res = await runner.resolve_interaction(
                    uid, ag.id, seen_interaction_id, {"approved": True}
                )
                assert res["mode"] == "resumed"

        assert seen_interaction_id is not None
        assert events[-1]["type"] == "turn_end"
        assert outside.read_text(encoding="utf-8") == "approved!"
        assert any(
            ev.get("type") == "agent_state" and ev.get("state") == "waiting_user"
            for _, ev in pub.events
        )

        # Simulate process restart: persisted waiting_user row in DB, empty hub
        async with async_session_factory() as session:
            svc = AgentService(session, file_store=fs, publisher=pub)
            stale_id = "int_after_restart"
            await svc.messages.create(
                agent_id=ag.id,
                role="assistant",
                status="waiting_user",
                content="请确认是否继续",
                pending_interaction={
                    "interaction_id": stale_id,
                    "kind": "ask_user",
                    "payload": {"question": "采用方案 A 还是 B？"},
                },
            )

        stream_cont = hub.open_stream(ag.id)
        cont_res = await runner.resolve_interaction(
            uid, ag.id, "int_after_restart", {"answer": "方案 A"}
        )
        assert cont_res["mode"] == "continued"
        cont_events = [ev async for ev in stream_cont]
        assert cont_events[-1]["type"] == "turn_end"
    finally:
        hub.reset_for_tests()
        async with async_session_factory() as session:
            await AgentService(session, file_store=fs, publisher=pub).agents.soft_delete_all_for_user(uid)


@pytest.mark.asyncio
async def test_master_four_primitives_and_spin_breaker(tmp_path: Path) -> None:
    uid = str(uuid4())
    fs = AgentFileStore(base_dir=tmp_path / "home")
    ws = tmp_path / "workspace"
    ws.mkdir()
    hub = AgentRunHub()
    pub = _FakePublisher()

    created_sub_id: list[str] = []

    def _dynamic_provider(call_idx: int, req: LLMRequest) -> list[LLMChunk]:
        # Distinguish Master Agent vs subordinate Agent via system prompt
        sys_text = str(req.messages[0].content or "")
        if "<master_role>" in sys_text:
            # Step 0: create_agent with initial_task (auto_start=True)
            if not any(m.role == "tool" for m in req.messages):
                return _tool_call_chunks(
                    "m_create",
                    "create_agent",
                    {
                        "name": "本地向量库调研",
                        "agent_md": "# 本地向量库调研\n\n目标：选出最适合桌面端的方案",
                        "initial_task": "对比 LanceDB 和 SQLite-vec 并给出结论",
                        "auto_start": True,
                    },
                )
            # Extract created agent_id from tool result
            tool_msg = next(m for m in reversed(req.messages) if m.role == "tool")
            data = json.loads(str(tool_msg.content))
            if "agent_id" in data and not created_sub_id:
                created_sub_id.append(data["agent_id"])
            return _text_chunks(f"已创建「本地向量库调研」并在后台启动（ID: {created_sub_id[0]}）。")
        # Subordinate agent replies immediately
        return _text_chunks("调研完成：推荐 LanceDB，零服务且支持混合检索。")

    provider = _ScriptedLLMProvider(_dynamic_provider)

    async def _resolver(_session, _uid, _agent) -> ResolvedAgentLLM:
        return ResolvedAgentLLM(provider=provider, model="mock-model", owns_provider=False)

    runner = AgentRunner(
        session_factory=async_session_factory,
        file_store=fs,
        hub=hub,
        publisher=pub,
        provider_resolver=_resolver,
        workspace_dir=ws,
        max_consecutive_errors=3,
    )

    async with async_session_factory() as session:
        svc = AgentService(session, file_store=fs, publisher=pub)
        master = await svc.get_or_create_master(uid)

    try:
        # 1. Master creates sub-agent and launches it asynchronously in background
        m_stream = hub.open_stream(master.id)
        await runner.enqueue_turn(uid, master.id, "帮我调研本地向量库")
        m_events = [ev async for ev in m_stream]
        assert m_events[-1]["type"] == "turn_end"
        assert len(created_sub_id) == 1
        sub_id = created_sub_id[0]

        # Wait briefly for background subordinate turn to finish
        for _ in range(50):
            if not hub.is_active(sub_id):
                break
            await asyncio.sleep(0.02)

        async with async_session_factory() as session:
            svc = AgentService(session, file_store=fs, publisher=pub)
            sub_agent = await svc.get_agent_or_404(uid, sub_id)
            sub_msgs = await svc.messages.list_for_agent(sub_id)
            assert sub_agent.has_unread is True  # finished in background with no subscriber
            assert len(sub_msgs) == 2
            assert sub_msgs[0].source == "master"
            assert "LanceDB" in sub_msgs[1].content

        # 2. Spin-breaker test on a separate agent calling an unknown tool repeatedly
        spin_provider = _ScriptedLLMProvider(
            [_tool_call_chunks("bad", "nonexistent_tool", {})] * 5
        )
        spin_runner = AgentRunner(
            session_factory=async_session_factory,
            file_store=fs,
            hub=hub,
            publisher=pub,
            provider_resolver=lambda _s, _u, _a: asyncio.sleep(
                0, result=ResolvedAgentLLM(provider=spin_provider, model="mock", owns_provider=False)
            ),
            workspace_dir=ws,
            max_consecutive_errors=3,
        )
        async with async_session_factory() as session:
            spin_ag = await AgentService(session, file_store=fs, publisher=pub).create_agent(
                uid, name="熔断测试"
            )
        s_stream = hub.open_stream(spin_ag.id)
        await spin_runner.enqueue_turn(uid, spin_ag.id, "触发熔断")
        s_events = [ev async for ev in s_stream]
        assert s_events[-1]["type"] == "turn_end"
        assert s_events[-1]["stopped_reason"] == "spin_breaker"
    finally:
        hub.reset_for_tests()
        async with async_session_factory() as session:
            await AgentService(session, file_store=fs, publisher=pub).agents.soft_delete_all_for_user(uid)


@pytest.mark.asyncio
async def test_agent_config_isolation_and_context_overrides(tmp_path: Path) -> None:
    from agentcore.agents.tools import build_agent_tools

    uid = str(uuid4())
    fs = AgentFileStore(base_dir=tmp_path / "home")
    ws = tmp_path / "workspace"
    ws.mkdir()
    hub = AgentRunHub()
    pub = _FakePublisher()

    fs.write_shared_md(uid, "GLOBAL_RULE_SECRET")

    async with async_session_factory() as session:
        svc = AgentService(session, file_store=fs, publisher=pub)
        master = await svc.get_or_create_master(uid)
        other = await svc.create_agent(uid, name="普通事务", agent_md="# 普通事务\nOTHER_DATA")
        private_ag = await svc.create_agent(
            uid,
            name="私密沙箱",
            agent_md="# 私密沙箱\nPRIVATE_DATA",
            config={
                "disabled_tools": ["files", "run"],
                "inject_shared_memory": False,
                "allow_cross_agent_read": False,
                "master_accessible": False,
            },
        )

    try:
        priv_cfg = fs.read_agent_config(uid, private_ag.id, is_master=False)
        prompt = build_agent_system_prompt(
            user_id=uid,
            agent=private_ag,
            file_store=fs,
            workspace_dir=ws.as_posix(),
            agent_config=priv_cfg,
        )
        assert "GLOBAL_RULE_SECRET" not in prompt
        assert "跨 Agent 档案与消息查阅已关闭" in prompt

        async def _noop_enqueue(*_a, **_kw):
            return None, 0

        # Subordinate with allow_cross_agent_read=False cannot read another agent's AGENT.md
        priv_tools = build_agent_tools(
            user_id=uid,
            agent=private_ag,
            session_factory=async_session_factory,
            file_store=fs,
            hub=hub,
            enqueue_turn=_noop_enqueue,
            publisher=pub,
            workspace_dir=ws,
            disabled_tool_groups=priv_cfg["disabled_tools"],
            allow_cross_agent_read=False,
        )
        assert "write_file" not in priv_tools
        assert "run_command" not in priv_tools
        assert "read_file" in priv_tools
        other_md_path = fs.agent_md_path(uid, other.id, is_master=False).as_posix()
        denied_read = await priv_tools["read_file"].execute({"path": other_md_path})
        assert "关闭跨 Agent" in str(denied_read)
        own_md_path = fs.agent_md_path(uid, private_ag.id, is_master=False).as_posix()
        own_read = await priv_tools["read_file"].execute({"path": own_md_path})
        assert "PRIVATE_DATA" in str(own_read)

        # Master cannot inspect, message, delete, or read files of master_accessible=False agent
        master_tools = build_agent_tools(
            user_id=uid,
            agent=master,
            session_factory=async_session_factory,
            file_store=fs,
            hub=hub,
            enqueue_turn=_noop_enqueue,
            publisher=pub,
            workspace_dir=ws,
            inaccessible_agent_ids=[private_ag.id],
        )
        inspect_res = await master_tools["inspect_agent"].execute({"agent_id": private_ag.id})
        send_res = await master_tools["send_to_agent"].execute(
            {"agent_id": private_ag.id, "instruction": "hi"}
        )
        del_res = await master_tools["delete_agent"].execute({"agent_id": private_ag.id})
        read_priv = await master_tools["read_file"].execute({"path": own_md_path})
        assert "仅用户直连" in str(inspect_res)
        assert "仅用户直连" in str(send_res)
        assert "仅用户直连" in str(del_res)
        assert "仅用户直连" in str(read_priv)
    finally:
        hub.reset_for_tests()
        async with async_session_factory() as session:
            await AgentService(session, file_store=fs, publisher=pub).agents.soft_delete_all_for_user(uid)
