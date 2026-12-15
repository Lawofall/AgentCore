"""编辑重发 / 重新生成（截断式）的 HTTP 行为。

守住四件事：替换后历史只剩一对消息、作废条数不含锚点本身、重新生成复用上一条用户消息、
运行中的 Agent 不允许截断（否则在跑的 job 会打到被删掉的历史上）。
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from uuid import uuid4

import httpx
import pytest

from agentcore.agents.files import AgentFileStore
from agentcore.agents.hub import AgentRunHub
from agentcore.agents.runner import AgentRunner, ResolvedAgentLLM
from agentcore.api.dependencies import get_current_user
from agentcore.api.routes.agents import get_agent_runner, get_file_store
from agentcore.db.base import async_session_factory
from agentcore.llm.provider.protocol import LLMChunk, LLMRequest, TokenUsage
from agentcore.main import app
from agentcore.realtime.events import NullEventPublisher


class _EchoProvider:
    """把最后一条用户消息回显进回答里，方便断言这一轮到底用的是哪段内容。"""

    async def complete(self, request: LLMRequest) -> Any:  # pragma: no cover
        raise NotImplementedError

    async def stream(self, request: LLMRequest) -> AsyncIterator[LLMChunk]:
        last_user = next(
            (str(m.content or "") for m in reversed(request.messages) if m.role == "user"),
            "",
        )
        yield LLMChunk(
            delta_content=f"答复：{last_user}",
            usage=TokenUsage(input_tokens=10, output_tokens=5),
        )


def _parse_sse_lines(raw: str) -> list[dict[str, Any]]:
    return [json.loads(line[6:]) for line in raw.splitlines() if line.startswith("data: ")]


@pytest.mark.asyncio
async def test_resend_replace_and_regenerate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    uid = str(uuid4())
    ws = tmp_path / "workspace"
    ws.mkdir()
    monkeypatch.setenv("AGENTCORE_WORKSPACE_DIR", str(ws))

    fs = AgentFileStore(base_dir=tmp_path / "home")
    hub = AgentRunHub()
    provider = _EchoProvider()

    async def _resolver(_session: Any, _uid: str, _agent: Any) -> ResolvedAgentLLM:
        return ResolvedAgentLLM(provider=provider, model="mock-model", owns_provider=False)

    runner = AgentRunner(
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
    app.dependency_overrides[get_agent_runner] = lambda: runner
    app.dependency_overrides[get_file_store] = lambda: fs

    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            master_id = (await client.get("/v1/agents/master")).json()["id"]

            for text in ("第一句", "第二句"):
                r = await client.post(
                    f"/v1/agents/{master_id}/chat", json={"content": text}
                )
                assert r.status_code == 200
                assert _parse_sse_lines(r.text)[-1]["type"] == "turn_end"

            msgs = (await client.get(f"/v1/agents/{master_id}")).json()["messages"]
            assert [m["role"] for m in msgs] == ["user", "assistant", "user", "assistant"]
            first_user = msgs[0]

            # --- 编辑重发：砍掉第一句及之后的 3 条，再写入新内容 ---
            r = await client.post(
                f"/v1/agents/{master_id}/messages/{first_user['id']}/resend",
                json={"mode": "replace", "content": "第一句（改）"},
            )
            assert r.status_code == 200
            assert "text/event-stream" in r.headers["content-type"]
            # 4 条被删，锚点算"被改写"不算"被丢掉"，故作废 3 条
            assert r.headers["x-agent-discarded"] == "3"
            assert r.headers["x-agent-user-message-id"] != first_user["id"]
            assert _parse_sse_lines(r.text)[-1]["type"] == "turn_end"

            after = (await client.get(f"/v1/agents/{master_id}")).json()["messages"]
            assert [m["role"] for m in after] == ["user", "assistant"]
            assert after[0]["content"] == "第一句（改）"
            assert after[1]["content"] == "答复：第一句（改）"

            # --- 重新生成：复用上一条用户消息，作废 0 条后续 ---
            r = await client.post(
                f"/v1/agents/{master_id}/messages/{after[1]['id']}/resend",
                json={"mode": "regenerate"},
            )
            assert r.status_code == 200
            assert r.headers["x-agent-discarded"] == "0"
            regen = (await client.get(f"/v1/agents/{master_id}")).json()["messages"]
            assert [m["role"] for m in regen] == ["user", "assistant"]
            assert regen[0]["id"] == after[0]["id"]
            assert regen[1]["id"] != after[1]["id"]
            assert regen[1]["content"] == "答复：第一句（改）"

            # --- 契约外的锚点与角色一律拒绝 ---
            r = await client.post(
                f"/v1/agents/{master_id}/messages/{uuid4()}/resend",
                json={"mode": "replace", "content": "x"},
            )
            assert r.status_code == 404

            r = await client.post(
                f"/v1/agents/{master_id}/messages/{regen[0]['id']}/resend",
                json={"mode": "regenerate"},
            )
            # 对用户消息点"重新生成"是语义错误，ValidationError → 422
            assert r.status_code == 422

            # --- 正在执行时禁止截断 ---
            gate = asyncio.Event()

            async def _blocked() -> None:
                await gate.wait()

            hub.enqueue(master_id, _blocked)
            r = await client.post(
                f"/v1/agents/{master_id}/messages/{regen[0]['id']}/resend",
                json={"mode": "replace", "content": "趁乱改一句"},
            )
            assert r.status_code == 409
            assert "正在执行" in r.json()["error"]["message"]

            gate.set()
            await asyncio.sleep(0.05)
            assert not hub.is_active(master_id)

            # 解除占用后恢复可用，且历史没被那次失败的请求动过
            r = await client.post(
                f"/v1/agents/{master_id}/messages/{regen[0]['id']}/resend",
                json={"mode": "replace", "content": "第三句"},
            )
            assert r.status_code == 200
            final = (await client.get(f"/v1/agents/{master_id}")).json()["messages"]
            assert [m["content"] for m in final] == ["第三句", "答复：第三句"]
    finally:
        for dep in (get_current_user, get_agent_runner, get_file_store):
            app.dependency_overrides.pop(dep, None)