"""Integration/unit tests for AgentRepository, AgentMessageRepository, and AgentService."""

from __future__ import annotations

from pathlib import Path
from uuid import uuid4

import pytest

from agentcore.agents.files import AgentFileStore
from agentcore.agents.service import AgentService
from agentcore.core.errors import ValidationError
from agentcore.db.base import async_session_factory
from agentcore.realtime.events import EventPublisher


class _FakePublisher(EventPublisher):
    def __init__(self) -> None:
        self.events: list[tuple[list[str], dict]] = []

    async def publish(self, user_ids, event) -> None:  # noqa: ANN001
        self.events.append((list(user_ids), dict(event)))


@pytest.mark.asyncio
async def test_agent_service_crud_master_trash_and_search(tmp_path: Path) -> None:
    uid = str(uuid4())
    file_store = AgentFileStore(base_dir=tmp_path)
    pub = _FakePublisher()

    async with async_session_factory() as session:
        svc = AgentService(session, file_store=file_store, publisher=pub)

        # Idempotent master bootstrap
        m1 = await svc.get_or_create_master(uid)
        m2 = await svc.get_or_create_master(uid)
        assert m1.id == m2.id
        assert m1.is_master is True
        assert file_store.agent_md_path(uid, m1.id, is_master=True).is_file()

        # Master cannot be deleted
        with pytest.raises(ValidationError):
            await svc.delete_agent(uid, m1.id)

        # Create regular agent with initial AGENT.md
        a1 = await svc.create_agent(uid, name="向量库调研", agent_md="# 向量库调研\n\n目标：对比 Qdrant 和 LanceDB")
        assert a1.is_master is False
        assert "Qdrant" in file_store.read_agent_md(uid, a1.id)
        assert any(ev["type"] == "agents_changed" for _, ev in pub.events)

        # Messages + inflight update + search_messages
        msg = await svc.messages.create(
            agent_id=a1.id,
            role="assistant",
            status="running",
            content="正在调研 LanceDB 内存占用",
        )
        updated = await svc.messages.update_inflight(
            msg.id,
            status="completed",
            content="LanceDB 在本地零服务部署表现最好，错误码 E_MEM_409 已解决",
            tool_steps=[{"id": "t1", "name": "web_search", "ok": True}],
        )
        assert updated is not None
        assert updated.status == "completed"

        hits = await svc.search_messages(uid, "LanceDB E_MEM_409")
        assert len(hits) == 1
        assert hits[0].agent_id == a1.id
        assert hits[0].agent_name == "向量库调研"

        # Unread flag cleared on open
        await svc.agents.mark_unread(a1.id)
        opened, msgs = await svc.open_agent(uid, a1.id)
        assert opened.has_unread is False
        assert len(msgs) == 1

        # Soft delete moves disk dir to .trash/ and excludes from search
        await svc.delete_agent(uid, a1.id)
        assert not file_store.agent_dir(uid, a1.id).exists()
        assert (file_store.trash_dir(uid) / a1.id / "AGENT.md").is_file()
        assert await svc.search_messages(uid, "LanceDB") == []

        # Clean up test user rows
        await svc.agents.soft_delete_all_for_user(uid)
