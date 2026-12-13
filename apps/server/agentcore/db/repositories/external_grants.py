"""Data access for agent-scoped external directory grants (W3)."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.core.types import new_id
from agentcore.db.models import Agent, AgentExternalGrant


class ExternalGrantRepository:
    """CRUD for ``agent_external_grants`` (``ON DELETE CASCADE`` from the agent)."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def list_for_agent(
        self, agent_id: str
    ) -> Sequence[AgentExternalGrant]:
        result = await self._session.execute(
            select(AgentExternalGrant)
            .where(AgentExternalGrant.agent_id == agent_id)
            .order_by(AgentExternalGrant.created_at.asc())
        )
        return result.scalars().all()

    async def list_root_ids_for_device(
        self, *, user_id: str, device_id: str
    ) -> list[str]:
        """Root ids this device registered, across the user's live agents.

        Read on fulfill (re)connect to rebuild that session's declared roots. The
        join scopes by owner so a device id guessed by another account cannot
        widen its own routing, and skips soft-deleted agents whose grants
        are on their way out anyway.
        """
        result = await self._session.execute(
            select(AgentExternalGrant.root_id)
            .join(
                Agent,
                Agent.id == AgentExternalGrant.agent_id,
            )
            .where(
                AgentExternalGrant.device_id == device_id,
                Agent.user_id == user_id,
                Agent.deleted_at.is_(None),
            )
            .distinct()
        )
        return [row for row in result.scalars().all() if row]

    async def upsert(
        self,
        *,
        agent_id: str,
        root_id: str,
        alias: str,
        label: str,
        mode: str,
        device_id: str | None = None,
        working_root: bool = False,
    ) -> AgentExternalGrant:
        """Insert or refresh by ``root_id`` (alias stable on same root).

        A re-registration from another install moves the binding: the folder is
        on whichever machine just proved it can resolve the path. A call without
        a device (non-desktop caller) leaves the existing binding alone rather
        than erasing the only record of where the folder lives. ``working_root``
        on a refresh only turns on (never off) so a re-POST cannot drop cwd.
        """
        result = await self._session.execute(
            select(AgentExternalGrant).where(
                AgentExternalGrant.agent_id == agent_id,
                AgentExternalGrant.root_id == root_id,
            )
        )
        row = result.scalar_one_or_none()
        now = datetime.now(UTC)
        if row is not None:
            row.label = label or row.label
            row.mode = mode
            if device_id:
                row.device_id = device_id
            if working_root:
                row.working_root = True
            row.updated_at = now
            await self._session.commit()
            await self._session.refresh(row)
            return row

        row = AgentExternalGrant(
            id=new_id(),
            agent_id=agent_id,
            alias=alias,
            root_id=root_id,
            label=label or alias,
            mode=mode,
            device_id=device_id,
            working_root=working_root,
            created_at=now,
            updated_at=now,
        )
        self._session.add(row)
        await self._session.commit()
        await self._session.refresh(row)
        return row

    async def delete_one(
        self,
        agent_id: str,
        *,
        alias: str | None = None,
        root_id: str | None = None,
    ) -> int:
        """Delete matching rows; return number removed."""
        stmt = delete(AgentExternalGrant).where(
            AgentExternalGrant.agent_id == agent_id
        )
        if alias is not None:
            stmt = stmt.where(AgentExternalGrant.alias == alias)
        if root_id is not None:
            stmt = stmt.where(AgentExternalGrant.root_id == root_id)
        result = await self._session.execute(stmt)
        await self._session.commit()
        return int(getattr(result, "rowcount", 0) or 0)

    async def clear_agent(self, agent_id: str) -> None:
        await self._session.execute(
            delete(AgentExternalGrant).where(
                AgentExternalGrant.agent_id == agent_id
            )
        )
        await self._session.commit()
