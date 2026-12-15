"""Data access layer for the minimal 2-table Agent core (``agents`` + ``agent_messages``)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import and_, delete, func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.core.search_query import parse_agent_search_terms
from agentcore.core.types import new_id
from agentcore.db.models import Agent, AgentMessage
from agentcore.db.repositories._base import _UNSET, _ilike_pattern, commit_or_flush, strip_nul


@dataclass(frozen=True, slots=True)
class MessageSearchHit:
    """One keyword-search match across active Agents' message histories."""

    message_id: str
    agent_id: str
    agent_name: str
    role: str
    content: str
    created_at: datetime


class AgentRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get_master(self, user_id: str) -> Agent | None:
        stmt = select(Agent).where(
            Agent.user_id == user_id,
            Agent.is_master.is_(True),
            Agent.deleted_at.is_(None),
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def get_or_create_master(
        self,
        user_id: str,
        *,
        default_name: str = "主 Agent",
        commit: bool = True,
    ) -> Agent:
        existing = await self.get_master(user_id)
        if existing is not None:
            return existing
        try:
            async with self._session.begin_nested():
                master = Agent(
                    id=new_id(),
                    user_id=user_id,
                    name=default_name,
                    is_master=True,
                )
                self._session.add(master)
                await self._session.flush()
        except IntegrityError:
            winner = await self.get_master(user_id)
            if winner is not None:
                return winner
            raise
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(master)
        return master

    async def create(
        self,
        *,
        user_id: str,
        name: str,
        is_master: bool = False,
        pinned: bool = False,
        commit: bool = True,
    ) -> Agent:
        agent = Agent(
            id=new_id(),
            user_id=user_id,
            name=(name or "").strip() or ("主 Agent" if is_master else "未命名"),
            is_master=is_master,
            pinned=pinned,
        )
        self._session.add(agent)
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def get_by_id(self, agent_id: str, *, user_id: str) -> Agent | None:
        stmt = select(Agent).where(
            Agent.id == agent_id,
            Agent.user_id == user_id,
            Agent.deleted_at.is_(None),
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def get_by_id_unscoped(
        self, agent_id: str, *, include_deleted: bool = False
    ) -> Agent | None:
        stmt = select(Agent).where(Agent.id == agent_id)
        if not include_deleted:
            stmt = stmt.where(Agent.deleted_at.is_(None))
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def list_sidebar(self, user_id: str, *, limit: int = 200) -> list[Agent]:
        stmt = (
            select(Agent)
            .where(Agent.user_id == user_id, Agent.deleted_at.is_(None))
            .order_by(Agent.is_master.desc(), Agent.pinned.desc(), Agent.updated_at.desc())
            .limit(limit)
        )
        return list((await self._session.execute(stmt)).scalars().all())

    async def list_active_non_master(self, user_id: str, *, limit: int = 200) -> list[Agent]:
        stmt = (
            select(Agent)
            .where(
                Agent.user_id == user_id,
                Agent.is_master.is_(False),
                Agent.deleted_at.is_(None),
            )
            .order_by(Agent.updated_at.desc())
            .limit(limit)
        )
        return list((await self._session.execute(stmt)).scalars().all())

    async def list_by_user(
        self, user_id: str, *, limit: int = 50, offset: int = 0
    ) -> tuple[list[Agent], int]:
        where = (Agent.user_id == user_id, Agent.deleted_at.is_(None))
        total = int(
            (await self._session.execute(select(func.count(Agent.id)).where(*where))).scalar() or 0
        )
        rows = list(
            (
                await self._session.execute(
                    select(Agent)
                    .where(*where)
                    .order_by(Agent.is_master.desc(), Agent.pinned.desc(), Agent.updated_at.desc())
                    .offset(offset)
                    .limit(limit)
                )
            )
            .scalars()
            .all()
        )
        return rows, total

    async def update(
        self,
        agent_id: str,
        *,
        user_id: str,
        name: str | object = _UNSET,
        pinned: bool | object = _UNSET,
        has_unread: bool | object = _UNSET,
        commit: bool = True,
    ) -> Agent | None:
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if agent is None:
            return None
        if name is not _UNSET and isinstance(name, str):
            cleaned = name.strip()
            if cleaned:
                agent.name = cleaned
        if pinned is not _UNSET and isinstance(pinned, bool):
            agent.pinned = pinned
        if has_unread is not _UNSET and isinstance(has_unread, bool):
            agent.has_unread = has_unread
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def touch_activity(self, agent_id: str, *, commit: bool = False) -> None:
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(updated_at=datetime.now(UTC))
        )
        await commit_or_flush(self._session, commit=commit)

    async def mark_read(self, agent_id: str, *, user_id: str, commit: bool = True) -> None:
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id, Agent.user_id == user_id)
            .values(has_unread=False)
        )
        await commit_or_flush(self._session, commit=commit)

    async def mark_unread(self, agent_id: str, *, commit: bool = True) -> None:
        await self._session.execute(
            update(Agent).where(Agent.id == agent_id).values(has_unread=True)
        )
        await commit_or_flush(self._session, commit=commit)

    async def soft_delete(
        self, agent_id: str, *, user_id: str, commit: bool = True
    ) -> bool:
        """Soft-delete a non-master Agent. Returns False if missing or is_master."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if agent is None or agent.is_master:
            return False
        agent.deleted_at = datetime.now(UTC)
        await commit_or_flush(self._session, commit=commit)
        return True

    async def soft_delete_all_for_user(self, user_id: str, *, commit: bool = True) -> int:
        result = await self._session.execute(
            update(Agent)
            .where(Agent.user_id == user_id, Agent.deleted_at.is_(None))
            .values(deleted_at=datetime.now(UTC))
        )
        await commit_or_flush(self._session, commit=commit)
        return int(getattr(result, "rowcount", 0) or 0)

    async def search_by_name(
        self,
        user_id: str,
        query: str,
        *,
        limit: int = 20,
    ) -> list[Agent]:
        terms = parse_agent_search_terms(query)
        if not terms:
            return []
        conds = [Agent.name.ilike(_ilike_pattern(t)) for t in terms]
        stmt = (
            select(Agent)
            .where(Agent.user_id == user_id, Agent.deleted_at.is_(None), and_(*conds))
            .order_by(Agent.is_master.desc(), Agent.updated_at.desc())
            .limit(limit)
        )
        return list((await self._session.execute(stmt)).scalars().all())


class AgentMessageRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(
        self,
        *,
        agent_id: str,
        role: str,
        content: str = "",
        source: str = "user",
        status: str = "completed",
        attachments: list[dict[str, Any]] | None = None,
        reasoning: str | None = None,
        tool_steps: list[dict[str, Any]] | None = None,
        pending_interaction: dict[str, Any] | None = None,
        usage: dict[str, Any] | None = None,
        commit: bool = True,
    ) -> AgentMessage:
        msg = AgentMessage(
            id=new_id(),
            agent_id=agent_id,
            role=role,
            source=source,
            status=status,
            content=strip_nul(content or ""),
            attachments=strip_nul(list(attachments or [])),
            reasoning=strip_nul(reasoning) if reasoning is not None else None,
            tool_steps=strip_nul(list(tool_steps or [])),
            pending_interaction=strip_nul(pending_interaction)
            if pending_interaction is not None
            else None,
            usage=strip_nul(usage) if usage is not None else None,
        )
        self._session.add(msg)
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(msg)
        return msg

    async def get_by_id(self, message_id: str) -> AgentMessage | None:
        stmt = select(AgentMessage).where(AgentMessage.id == message_id)
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def update_inflight(
        self,
        message_id: str,
        *,
        content: str | object = _UNSET,
        reasoning: str | None | object = _UNSET,
        tool_steps: list[dict[str, Any]] | object = _UNSET,
        status: str | object = _UNSET,
        pending_interaction: dict[str, Any] | None | object = _UNSET,
        usage: dict[str, Any] | None | object = _UNSET,
        commit: bool = True,
    ) -> AgentMessage | None:
        msg = await self.get_by_id(message_id)
        if msg is None:
            return None
        if content is not _UNSET and isinstance(content, str):
            msg.content = strip_nul(content)
        if reasoning is not _UNSET:
            msg.reasoning = strip_nul(reasoning) if isinstance(reasoning, str) else None
        if tool_steps is not _UNSET and isinstance(tool_steps, list):
            msg.tool_steps = strip_nul(tool_steps)
        if status is not _UNSET and isinstance(status, str):
            msg.status = status
        if pending_interaction is not _UNSET:
            msg.pending_interaction = (
                strip_nul(pending_interaction) if isinstance(pending_interaction, dict) else None
            )
        if usage is not _UNSET:
            msg.usage = strip_nul(usage) if isinstance(usage, dict) else None
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(msg)
        return msg

    async def list_for_agent(
        self,
        agent_id: str,
        *,
        limit: int = 200,
    ) -> list[AgentMessage]:
        """Return the latest ``limit`` messages in chronological order."""
        sub = (
            select(AgentMessage)
            .where(AgentMessage.agent_id == agent_id)
            .order_by(AgentMessage.created_at.desc())
            .limit(limit)
        )
        rows = list((await self._session.execute(sub)).scalars().all())
        rows.reverse()
        return rows

    async def list_recent_window(self, agent_id: str, *, limit: int) -> list[AgentMessage]:
        """Return sliding-window messages for LLM input (chronological order)."""
        return await self.list_for_agent(agent_id, limit=limit)

    async def delete_from(
        self,
        agent_id: str,
        message_id: str,
        *,
        inclusive: bool = True,
        commit: bool = True,
    ) -> int:
        """Physically delete this message and everything after it (created_at, id order).

        「编辑重发 / 重新生成」的唯一写入原语：对话是线性的，回退就是砍掉尾巴。
        用 (created_at, id) 定序而不是只比 created_at —— 同一事务里连插两条时时间戳
        可能相同，只比时间会把兄弟行一起删掉或漏删。物理删除是有意为之：作废的历史
        不再参与上下文，也不该出现在搜索里。
        """
        anchor = await self.get_by_id(message_id)
        if anchor is None or anchor.agent_id != agent_id:
            return 0
        stmt = (
            select(AgentMessage.id, AgentMessage.created_at)
            .where(AgentMessage.agent_id == agent_id)
            .order_by(AgentMessage.created_at, AgentMessage.id)
        )
        rows = (await self._session.execute(stmt)).all()
        key = (anchor.created_at, anchor.id)
        victims: list[str] = []
        for msg_id, created_at in rows:
            position = (created_at, msg_id)
            if position > key or (inclusive and position == key):
                victims.append(str(msg_id))
        if not victims:
            return 0
        await self._session.execute(delete(AgentMessage).where(AgentMessage.id.in_(victims)))
        await commit_or_flush(self._session, commit=commit)
        return len(victims)

    async def previous_user_message(
        self, agent_id: str, message_id: str
    ) -> AgentMessage | None:
        """这条消息之前最近的一条用户消息（regenerate 的锚点）。"""
        anchor = await self.get_by_id(message_id)
        if anchor is None or anchor.agent_id != agent_id:
            return None
        rows = await self.list_for_agent(agent_id, limit=500)
        for index, msg in enumerate(rows):
            if msg.id != anchor.id:
                continue
            for prev in reversed(rows[:index]):
                if prev.role == "user":
                    return prev
            return None
        return None

    async def counts_for_agents(self, agent_ids: Sequence[str]) -> dict[str, int]:
        if not agent_ids:
            return {}
        stmt = (
            select(AgentMessage.agent_id, func.count(AgentMessage.id))
            .where(AgentMessage.agent_id.in_(list(agent_ids)))
            .group_by(AgentMessage.agent_id)
        )
        rows = (await self._session.execute(stmt)).all()
        return {str(aid): int(cnt) for aid, cnt in rows}

    async def mark_running_interrupted(self, *, commit: bool = True) -> int:
        """Boot sweep: mark stale ``running`` rows as ``interrupted``, preserving partial output."""
        res = await self._session.execute(
            update(AgentMessage)
            .where(AgentMessage.status == "running")
            .values(status="interrupted")
        )
        await commit_or_flush(self._session, commit=commit)
        return int(getattr(res, "rowcount", 0) or 0) if isinstance(res, CursorResult) else 0

    async def search_messages(
        self,
        user_id: str,
        query: str,
        *,
        agent_id: str | None = None,
        limit: int = 10,
    ) -> list[MessageSearchHit]:
        """Keyword search across active Agents' message bodies (shared by UI ⌘K & AI tool)."""
        terms = parse_agent_search_terms(query)
        if not terms:
            return []
        conds = [
            Agent.user_id == user_id,
            Agent.deleted_at.is_(None),
            AgentMessage.content != "",
            *(AgentMessage.content.ilike(_ilike_pattern(t)) for t in terms),
        ]
        if agent_id:
            conds.append(AgentMessage.agent_id == agent_id)

        stmt = (
            select(
                AgentMessage.id,
                AgentMessage.agent_id,
                Agent.name,
                AgentMessage.role,
                AgentMessage.content,
                AgentMessage.created_at,
            )
            .join(Agent, Agent.id == AgentMessage.agent_id)
            .where(and_(*conds))
            .order_by(AgentMessage.created_at.desc())
            .limit(limit)
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            MessageSearchHit(
                message_id=str(r[0]),
                agent_id=str(r[1]),
                agent_name=str(r[2]),
                role=str(r[3]),
                content=str(r[4]),
                created_at=r[5],
            )
            for r in rows
        ]
