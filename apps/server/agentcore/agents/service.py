"""Agent business service: coordinates DB rows, file-native archives, and realtime signals."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.agents.files import AgentFileStore, get_agent_file_store
from agentcore.agents.repository import AgentMessageRepository, AgentRepository, MessageSearchHit
from agentcore.core.errors import NotFoundError, ValidationError
from agentcore.core.logging import get_logger
from agentcore.db.models import Agent, AgentMessage
from agentcore.db.repositories._base import _UNSET
from agentcore.realtime.events import EventPublisher, NullEventPublisher

logger = get_logger(__name__)


def _default_publisher() -> EventPublisher:
    try:
        from agentcore.realtime.hub import default_event_hub

        return default_event_hub()
    except Exception:  # noqa: BLE001
        return NullEventPublisher()


class AgentService:
    """High-level Agent lifecycle facade (CRUD, master bootstrap, file sync, realtime fanout)."""

    def __init__(
        self,
        session: AsyncSession,
        *,
        file_store: AgentFileStore | None = None,
        publisher: EventPublisher | None = None,
    ) -> None:
        self._session = session
        self._agents = AgentRepository(session)
        self._messages = AgentMessageRepository(session)
        self._files = file_store or get_agent_file_store()
        self._publisher = publisher if publisher is not None else _default_publisher()

    @property
    def agents(self) -> AgentRepository:
        return self._agents

    @property
    def messages(self) -> AgentMessageRepository:
        return self._messages

    @property
    def files(self) -> AgentFileStore:
        return self._files

    async def _broadcast_agents_changed(self, user_id: str) -> None:
        try:
            await self._publisher.publish([user_id], {"type": "agents_changed"})
        except Exception as exc:  # noqa: BLE001
            logger.warning("agents.realtime_publish_failed", user_id=user_id, error=str(exc))

    async def get_or_create_master(self, user_id: str) -> Agent:
        master = await self._agents.get_or_create_master(user_id)
        self._files.ensure_agent_layout(
            user_id, master.id, name=master.name, is_master=True
        )
        return master

    async def list_sidebar(self, user_id: str, *, query: str | None = None) -> list[Agent]:
        await self.get_or_create_master(user_id)
        q = (query or "").strip()
        if not q:
            return await self._agents.list_sidebar(user_id)

        name_hits = await self._agents.search_by_name(user_id, q, limit=50)
        msg_hits = await self._messages.search_messages(user_id, q, limit=50)
        seen: dict[str, Agent] = {a.id: a for a in name_hits}
        missing_ids = [h.agent_id for h in msg_hits if h.agent_id not in seen]
        if missing_ids:
            all_agents = await self._agents.list_sidebar(user_id)
            by_id = {a.id: a for a in all_agents}
            for aid in missing_ids:
                if aid in by_id and aid not in seen:
                    seen[aid] = by_id[aid]
        return sorted(
            seen.values(),
            key=lambda a: (a.is_master, a.pinned, a.updated_at),
            reverse=True,
        )

    async def create_agent(
        self,
        user_id: str,
        *,
        name: str,
        agent_md: str | None = None,
        pinned: bool = False,
        config: dict[str, object] | None = None,
    ) -> Agent:
        cleaned = (name or "").strip()
        if not cleaned:
            raise ValidationError("Agent 名称不能为空")
        agent = await self._agents.create(
            user_id=user_id, name=cleaned, is_master=False, pinned=pinned
        )
        initial = agent_md if (agent_md and agent_md.strip()) else f"# {cleaned}\n\n"
        self._files.ensure_agent_layout(
            user_id, agent.id, name=agent.name, is_master=False, initial_md=initial
        )
        if config:
            self._files.write_agent_config(
                user_id, agent.id, dict(config), is_master=False
            )
        await self._broadcast_agents_changed(user_id)
        return agent

    async def get_agent_or_404(self, user_id: str, agent_id: str) -> Agent:
        agent = await self._agents.get_by_id(agent_id, user_id=user_id)
        if agent is None:
            raise NotFoundError("Agent 不存在")
        return agent

    async def open_agent(
        self,
        user_id: str,
        agent_id: str,
        *,
        message_limit: int = 200,
    ) -> tuple[Agent, list[AgentMessage]]:
        agent = await self.get_agent_or_404(user_id, agent_id)
        self._files.ensure_agent_layout(
            user_id, agent.id, name=agent.name, is_master=agent.is_master
        )
        if agent.has_unread:
            await self._agents.mark_read(agent.id, user_id=user_id)
            agent.has_unread = False
            await self._broadcast_agents_changed(user_id)
        messages = await self._messages.list_for_agent(agent.id, limit=message_limit)
        return agent, messages

    async def update_agent(
        self,
        user_id: str,
        agent_id: str,
        *,
        name: str | object = _UNSET,
        pinned: bool | object = _UNSET,
    ) -> Agent:
        agent = await self._agents.update(
            agent_id, user_id=user_id, name=name, pinned=pinned
        )
        if agent is None:
            raise NotFoundError("Agent 不存在")
        await self._broadcast_agents_changed(user_id)
        return agent

    async def delete_agent(self, user_id: str, agent_id: str) -> None:
        agent = await self.get_agent_or_404(user_id, agent_id)
        if agent.is_master:
            raise ValidationError("主 Agent 不可删除")
        deleted = await self._agents.soft_delete(agent_id, user_id=user_id)
        if not deleted:
            raise NotFoundError("Agent 不存在")
        self._files.trash_agent_dir(user_id, agent_id)
        await self._broadcast_agents_changed(user_id)

    async def search_messages(
        self,
        user_id: str,
        query: str,
        *,
        agent_id: str | None = None,
        limit: int = 10,
    ) -> list[MessageSearchHit]:
        return await self._messages.search_messages(
            user_id, query, agent_id=agent_id, limit=limit
        )
