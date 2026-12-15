"""HTTP + SSE integration tests for ``/v1/agents`` routes."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from agentcore.agents.files import AgentFileStore
from agentcore.agents.hub import AgentRunHub
from agentcore.agents.runner import AgentRunner, ResolvedAgentLLM
from agentcore.agents.service import AgentService
from agentcore.api.dependencies import get_current_user
from agentcore.api.routes.agents import get_agent_runner, get_file_store
from agentcore.db.base import async_session_factory
from agentcore.llm.provider.protocol import (
    LLMChunk,
    LLMRequest,
    LLMResponse,
    TokenUsage,
    ToolCallDelta,
)
from agentcore.main import app
from agentcore.realtime.events import NullEventPublisher


class _MockProvider:
    async def complete(self, request: LLMRequest) -> LLMResponse:  # pragma: no cover
        raise NotImplementedError

    async def stream(self, request: LLMRequest) -> AsyncIterator[LLMChunk]:
        sys_text = str(request.messages[0].content or "")
        if "<master_role>" in sys_text:
            if not any(m.role == "tool" for m in request.messages):
                yield LLMChunk(
                    delta_tool_calls=[
                        ToolCallDelta(
                            index=0,
                            id="call_create_1",
                            function_name="create_agent",
                            arguments_delta=json.dumps(
                                {
                                    "name": "竞品分析",
                                    "agent_md": "# 竞品分析\n\n目标：整理 3 个竞品的核心差异",
                                    "initial_task": "列出 3 个竞品并总结关键差异",
                                    "auto_start": True,
                                },
                                ensure_ascii=False,
                            ),
                        )
                    ],
                    usage=TokenUsage(input_tokens=10, output_tokens=5),
                )
                return
            yield LLMChunk(
                delta_content="已为你创建「竞品分析」并在后台启动。",
                usage=TokenUsage(input_tokens=20, output_tokens=10),
            )
            return
        yield LLMChunk(
            delta_content="竞品 A/B/C 的差异已整理完毕，关键代号 COMP_2026。",
            usage=TokenUsage(input_tokens=15, output_tokens=12),
        )


def _parse_sse_lines(raw: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for line in raw.splitlines():
        if line.startswith("data: "):
            events.append(json.loads(line[6:]))
    return events


@pytest.mark.asyncio
async def test_agents_api_end_to_end(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    uid = str(uuid4())
    ws = tmp_path / "workspace"
    ws.mkdir()
    monkeypatch.setenv("AGENTCORE_WORKSPACE_DIR", str(ws))

    fs = AgentFileStore(base_dir=tmp_path / "home")
    hub = AgentRunHub()
    provider = _MockProvider()

    async def _resolver(_session, _uid, _agent) -> ResolvedAgentLLM:
        return ResolvedAgentLLM(provider=provider, model="mock-model", owns_provider=False)

    test_runner = AgentRunner(
        session_factory=async_session_factory,
        file_store=fs,
        hub=hub,
        publisher=NullEventPublisher(),
        provider_resolver=_resolver,
        workspace_dir=ws,
    )

    async def _fake_user() -> Any:
        return SimpleNamespace(user_id=uid, email=f"{uid}@test.local", role="user")

    app.dependency_overrides[get_current_user] = _fake_user
    app.dependency_overrides[get_agent_runner] = lambda: test_runner
    app.dependency_overrides[get_file_store] = lambda: fs

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            # 1. Bootstrap master
            r = await client.get("/v1/agents/master")
            assert r.status_code == 200
            master = r.json()
            assert master["is_master"] is True
            master_id = master["id"]

            # 2. SHARED.md CRUD
            r = await client.put("/v1/agents/shared-memory", json={"content": "统一用中文回答"})
            assert r.status_code == 200
            assert (await client.get("/v1/agents/shared-memory")).json()["content"] == "统一用中文回答"

            # 3. Chat with Master Agent -> creates sub-agent & launches in background
            r = await client.post(
                f"/v1/agents/{master_id}/chat",
                json={"content": "帮我做竞品分析"},
            )
            assert r.status_code == 200
            assert "text/event-stream" in r.headers["content-type"]
            events = _parse_sse_lines(r.text)
            assert events[0]["type"] == "turn_start"
            assert any(e["type"] == "tool_end" and e["name"] == "create_agent" for e in events)
            # 派活落点：tool_end.display 直接给客户端 agent_id/name，前端据此挂「打开「XX」」。
            created_end = next(
                e for e in events if e["type"] == "tool_end" and e["name"] == "create_agent"
            )
            assert created_end["display"]["kind"] == "agent_created"
            assert created_end["display"]["agent_name"] == "竞品分析"
            assert created_end["display"]["agent_id"]
            assert events[-1]["type"] == "turn_end"

            # 4. Sidebar list now has Master + created sub-agent
            listed = (await client.get("/v1/agents")).json()
            assert len(listed["items"]) == 2
            sub = next(i for i in listed["items"] if not i["is_master"])
            sub_id = sub["id"]
            assert sub["name"] == "竞品分析"

            # Wait for background turn on sub-agent to finish
            for _ in range(50):
                if not hub.is_active(sub_id):
                    break
                await asyncio.sleep(0.02)

            # 5. Open sub-agent -> returns messages and clears has_unread
            detail = (await client.get(f"/v1/agents/{sub_id}")).json()
            assert detail["agent"]["has_unread"] is False
            assert len(detail["messages"]) == 2
            assert "COMP_2026" in detail["messages"][1]["content"]

            # 6. Agent living profile & memory files CRUD
            r = await client.put(
                f"/v1/agents/{sub_id}/files/memory/pricing.md",
                json={"content": "---\ndescription: 竞品定价表\n---\n- A: 99"},
            )
            assert r.status_code == 200
            files_list = (await client.get(f"/v1/agents/{sub_id}/files")).json()
            assert files_list["memory_total"] == 1
            assert files_list["memories"][0]["rel_path"] == "memory/pricing.md"
            r = await client.delete(f"/v1/agents/{sub_id}/files/memory/pricing.md")
            assert r.status_code == 204

            # 7. Cross-agent message search
            search_res = (await client.get("/v1/agents/search-messages", params={"q": "COMP_2026"})).json()
            assert len(search_res["items"]) == 1
            assert search_res["items"][0]["agent_id"] == sub_id

            # 8. Rename + pin + per-agent model_override
            patched = (
                await client.patch(
                    f"/v1/agents/{sub_id}",
                    json={
                        "name": "竞品分析 Q2",
                        "pinned": True,
                        "model_override": {"origin": "platform", "model": "deepseek-reasoner"},
                    },
                )
            ).json()
            assert patched["name"] == "竞品分析 Q2"
            assert patched["pinned"] is True
            assert patched["model_override"]["model"] == "deepseek-reasoner"

            # Clear per-agent model_override
            cleared = (
                await client.patch(f"/v1/agents/{sub_id}", json={"model_override": None})
            ).json()
            assert cleared["model_override"] is None

            # 9. Attachment upload & workspace listing
            import base64

            up = await client.post(
                "/v1/agents/attachments",
                json={
                    "name": "shot.png",
                    "content_base64": base64.b64encode(b"\x89PNG\r\n\x1a\nfake").decode("ascii"),
                    "mime_type": "image/png",
                },
            )
            assert up.status_code == 200
            assert Path(up.json()["path"]).is_file()

            reports = fs.resolve_workspace_dir(uid) / "reports"
            reports.mkdir(parents=True, exist_ok=True)
            (reports / "summary.md").write_text("# Summary\nOK", encoding="utf-8")
            w_list = (await client.get("/v1/agents/workspace", params={"path": "reports"})).json()
            assert len(w_list["entries"]) == 1
            assert w_list["entries"][0]["name"] == "summary.md"

            # 10. Delete master rejected (422), delete sub-agent succeeds (204)
            assert (await client.delete(f"/v1/agents/{master_id}")).status_code == 422
            assert (await client.delete(f"/v1/agents/{sub_id}")).status_code == 204
            assert (fs.trash_dir(uid) / sub_id / "AGENT.md").is_file()

            # 11. Per-user settings (workspace_dir, default_model & master_model)
            custom_ws = tmp_path / "custom_ws"
            s_put = await client.put(
                "/v1/agents/settings",
                json={
                    "workspace_dir": str(custom_ws),
                    "default_model": {"origin": "platform", "model": "deepseek-chat"},
                    "master_model": {"origin": "platform", "model": "deepseek-reasoner"},
                },
            )
            assert s_put.status_code == 200
            s_data = s_put.json()
            assert s_data["default_model"]["model"] == "deepseek-chat"
            assert s_data["master_model"]["model"] == "deepseek-reasoner"
            assert Path(s_data["effective_workspace_dir"]).resolve() == custom_ws.resolve()
            assert custom_ws.is_dir()

            # Reset settings to defaults
            s_reset = await client.put(
                "/v1/agents/settings",
                json={"workspace_dir": None, "default_model": None, "master_model": None},
            )
            assert s_reset.status_code == 200
            assert s_reset.json()["workspace_dir"] is None
            assert s_reset.json()["default_model"] is None
            assert s_reset.json()["master_model"] is None

            # 12. Manual user-created sub-agent with deep customization + isolation
            repo_ws = tmp_path / "repo_ws"
            create_res = await client.post(
                "/v1/agents",
                json={
                    "name": "代码审查员",
                    "agent_md": "# 代码审查员\n\n只读审查 PR",
                    "pinned": True,
                    "config": {
                        "workspace_dir": str(repo_ws),
                        "disabled_tools": ["files", "run"],
                        "mcp_mode": "none",
                        "inject_shared_memory": False,
                        "allow_cross_agent_read": False,
                        "master_accessible": False,
                        "max_steps": 15,
                    },
                },
            )
            assert create_res.status_code == 201
            custom_agent = create_res.json()
            custom_id = custom_agent["id"]
            assert custom_agent["name"] == "代码审查员"
            assert custom_agent["pinned"] is True
            assert custom_agent["has_custom_config"] is True
            assert custom_agent["master_accessible"] is False
            assert repo_ws.is_dir()

            custom_detail = (await client.get(f"/v1/agents/{custom_id}")).json()
            assert custom_detail["config"]["disabled_tools"] == ["files", "run"]
            assert custom_detail["config"]["mcp_mode"] == "none"
            assert custom_detail["config"]["inject_shared_memory"] is False
            assert custom_detail["config"]["allow_cross_agent_read"] is False
            assert custom_detail["config"]["master_accessible"] is False
            assert custom_detail["config"]["max_steps"] == 15
            assert Path(custom_detail["effective_workspace_dir"]).resolve() == repo_ws.resolve()

            # Update nested config via PATCH
            patch_cfg = await client.patch(
                f"/v1/agents/{custom_id}",
                json={
                    "config": {
                        "master_accessible": True,
                        "disabled_tools": [],
                        "max_steps": None,
                    }
                },
            )
            assert patch_cfg.status_code == 200
            assert patch_cfg.json()["master_accessible"] is True
            reloaded = (await client.get(f"/v1/agents/{custom_id}")).json()
            assert reloaded["config"]["disabled_tools"] == []
            assert reloaded["config"]["max_steps"] is None
            assert reloaded["config"]["workspace_dir"] == repo_ws.resolve().as_posix()

            # Settings endpoint exposes built-in tool groups for per-Agent config UI
            settings_data = (await client.get("/v1/agents/settings")).json()
            group_ids = [g["id"] for g in settings_data["tool_groups"]]
            assert set(group_ids) == {"files", "look", "run", "web", "ask_user"}

            # Legacy account tool-switches endpoint removed
            assert (await client.get("/v1/users/me/tool-switches")).status_code == 404
    finally:
        app.dependency_overrides.clear()
        hub.reset_for_tests()
        async with async_session_factory() as session:
            await AgentService(session, file_store=fs, publisher=NullEventPublisher()).agents.soft_delete_all_for_user(uid)
