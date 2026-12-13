"""Agent data access (the agent itself; folders/messages/grants are siblings)."""

from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from typing import Any, cast

from sqlalchemy import case, delete, exists, func, or_, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.core.search_query import (
    SEARCH_VISIBLE_ROLES,
    parse_agent_search_terms,
)
from agentcore.core.types import is_uuid_id, new_id
from agentcore.db.models import (
    Agent,
    CostCall,
    CostEvent,
    Folder,
    LlmModelProfile,
    Message,
    TurnMetricsRow,
    TurnQueueItem,
    User,
)
from agentcore.db.repositories._desk_visibility import (
    agent_deleted_visible_clause,
    agent_in_live_container_clause,
    agent_visible_clause,
)

from ._base import (
    _UNSET,
    HIDDEN_AGENT_MODES,
    _ilike_pattern,
    _sum_int,
    commit_or_flush,
)
from ._stream_state_cascade import delete_stream_state_for_agent

_after_agents_removed: Callable[[Sequence[str]], None] | None = None


def bind_agents_removed(fn: Callable[[Sequence[str]], None] | None) -> None:
    """Runtime registers the in-process FIFO drop. ``db`` does not import runtime."""
    global _after_agents_removed
    _after_agents_removed = fn


def _drop_turn_queue_memory(agent_ids: Sequence[str]) -> None:
    """Drop in-process FIFO rows after the durable rows are already gone.

    Restart reloads ``turn_queue_items``. The hook stops a live process from
    draining an agent that was just soft- or hard-deleted.
    """
    hook = _after_agents_removed
    if hook is not None:
        hook(agent_ids)


def _name_or_visible_body_hit(term: str):
    """Agent matches ``term`` in name or visible user/assistant body."""
    return or_(
        Agent.name.ilike(_ilike_pattern(term)),
        exists(
            select(Message.id).where(
                Message.agent_id == Agent.id,
                Message.role.in_(SEARCH_VISIBLE_ROLES),
                Message.content.is_not(None),
                Message.content.ilike(_ilike_pattern(term)),
            )
        ),
    )


class AgentRepository:
    def __init__(self, session: AsyncSession):
        self._session = session

    async def create(
        self,
        *,
        user_id: str,
        name: str | None = None,
        is_master: bool = False,
        purpose: str | None = None,
        summary: str | None = None,
        status: str = "active",
        merged_into_id: str | None = None,
        merged_context: str | None = None,
        created_by_agent_id: str | None = None,
        pinned: bool = False,
        folder_id: str | None = None,
        mode: str = "chat",
        local_container_root_id: str | None = None,
        permission_axes: dict | None = None,
        assembly_id: str | None = None,
        model_override: dict | None = None,
        client_request_id: str | None = None,
        commit: bool = True,
    ) -> Agent:
        # Omit name when not provided so the DB server_default ('') applies.
        # ``agents.name`` is NOT NULL; passing an explicit None would emit
        # ``INSERT ... name=NULL`` and violate the constraint.
        #
        # ``folder_id`` files the agent at creation so it starts in its folder's
        # workspace from its very first turn.
        #
        # ``mode`` is "chat" for a normal agent; a "handoff" agent is the hidden
        # host for a local→云 cloud job's team run, excluded by HIDDEN_AGENT_MODES.
        #
        # ``client_request_id`` is the caller's idempotency key; HTTP callers go
        # through :meth:`create_idempotent` rather than calling here directly.
        agent = Agent(id=new_id(), user_id=user_id)
        if name is not None:
            agent.name = name
        if is_master:
            agent.is_master = True
        if purpose is not None:
            agent.purpose = purpose
        if summary is not None:
            agent.summary = summary
        if status != "active":
            agent.status = status
        if merged_into_id is not None:
            agent.merged_into_id = merged_into_id
        if merged_context is not None:
            agent.merged_context = merged_context
        if created_by_agent_id is not None:
            agent.created_by_agent_id = created_by_agent_id
        if pinned:
            agent.pinned = True
        if folder_id is not None:
            agent.folder_id = folder_id
        if mode != "chat":
            agent.mode = mode
        if local_container_root_id is not None:
            agent.local_container_root_id = local_container_root_id
        if permission_axes is not None:
            agent.permission_axes = permission_axes
        if assembly_id is not None:
            agent.assembly_id = assembly_id
        if model_override is not None:
            agent.model_override = model_override
        if client_request_id is not None:
            agent.client_request_id = client_request_id
        self._session.add(agent)
        await commit_or_flush(self._session, commit=commit)
        await self._session.refresh(agent)
        return agent

    async def get_by_client_request_id(
        self, *, user_id: str, client_request_id: str
    ) -> Agent | None:
        """The agent this user's idempotency key already created, if any.

        Deliberately **not** filtered by ``deleted_at``: this predicate has to match
        ``uq_agents_user_client_request`` exactly, or a key whose agent was since
        deleted would miss here, fail the insert on the still-live index row, and
        miss the re-query too.
        """
        result = await self._session.execute(
            select(Agent).where(
                Agent.user_id == user_id,
                Agent.client_request_id == client_request_id,
            )
        )
        return result.scalar_one_or_none()

    async def create_idempotent(
        self,
        *,
        user_id: str,
        client_request_id: str,
        name: str | None = None,
        purpose: str | None = None,
        created_by_agent_id: str | None = None,
        pinned: bool = False,
        folder_id: str | None = None,
        local_container_root_id: str | None = None,
        permission_axes: dict | None = None,
        assembly_id: str | None = None,
        model_override: dict | None = None,
    ) -> tuple[Agent, bool]:
        """Create an agent once per ``client_request_id``; returns ``(agent, created)``.

        Two layers: a quick lookup catches retries seconds later, while a savepoint
        around the INSERT catches concurrent races on ``uq_agents_user_client_request``
        without expiring caller-held ORM objects on the outer session.
        """
        existing = await self.get_by_client_request_id(
            user_id=user_id, client_request_id=client_request_id
        )
        if existing is not None:
            return existing, False
        try:
            async with self._session.begin_nested():
                agent = await self.create(
                    user_id=user_id,
                    name=name,
                    purpose=purpose,
                    created_by_agent_id=created_by_agent_id,
                    pinned=pinned,
                    folder_id=folder_id,
                    local_container_root_id=local_container_root_id,
                    permission_axes=permission_axes,
                    assembly_id=assembly_id,
                    model_override=model_override,
                    client_request_id=client_request_id,
                    commit=False,
                )
        except IntegrityError:
            winner = await self.get_by_client_request_id(
                user_id=user_id, client_request_id=client_request_id
            )
            if winner is None:
                raise
            return winner, False
        await self._session.commit()
        return agent, True

    async def get_master(self, user_id: str) -> Agent | None:
        """Return the user's live master Agent, or ``None`` if not yet created."""
        result = await self._session.execute(
            select(Agent).where(
                Agent.user_id == user_id,
                Agent.is_master.is_(True),
                Agent.deleted_at.is_(None),
            )
        )
        return result.scalar_one_or_none()

    async def get_or_create_master(
        self,
        user_id: str,
        *,
        default_name: str = "主 Agent",
        commit: bool = True,
    ) -> Agent:
        """Return the user's master Agent, creating it atomically if absent.

        Handles concurrent inserts against ``uq_agents_user_master`` via a savepoint
        rollback and re-select so two racing requests return the same master row
        without expiring outer-session objects.
        """
        existing = await self.get_master(user_id)
        if existing is not None:
            return existing
        try:
            async with self._session.begin_nested():
                agent = await self.create(
                    user_id=user_id,
                    name=default_name,
                    is_master=True,
                    commit=False,
                )
        except IntegrityError:
            winner = await self.get_master(user_id)
            if winner is None:
                raise
            return winner
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def list_active_for_roster(
        self, user_id: str, *, limit: int = 50
    ) -> list[Agent]:
        """Non-master active agents visible to the master Agent's roster.

        Ordered by ``pinned DESC, updated_at DESC``, excluding soft-deleted rows,
        hidden infra modes, and agents inside soft-deleted folders.
        """
        result = await self._session.execute(
            select(Agent)
            .where(
                agent_in_live_container_clause(user_id),
                Agent.deleted_at.is_(None),
                Agent.is_master.is_(False),
                Agent.status == "active",
                Agent.mode.notin_(HIDDEN_AGENT_MODES),
            )
            .order_by(Agent.pinned.desc(), Agent.updated_at.desc())
            .limit(limit)
        )
        return list(result.scalars().all())

    async def list_sidebar(
        self,
        user_id: str,
        *,
        include_archived: bool = True,
        limit: int = 100,
    ) -> list[Agent]:
        """Non-deleted user agents for the sidebar, master first then pinned/recent."""
        stmt = select(Agent).where(
            agent_in_live_container_clause(user_id),
            Agent.deleted_at.is_(None),
            Agent.mode.notin_(HIDDEN_AGENT_MODES),
        )
        if not include_archived:
            stmt = stmt.where(Agent.status == "active")
        result = await self._session.execute(
            stmt.order_by(
                Agent.is_master.desc(),
                Agent.pinned.desc(),
                Agent.updated_at.desc(),
            ).limit(limit)
        )
        return list(result.scalars().all())

    async def update_summary(
        self,
        agent_id: str,
        *,
        summary: str,
        updated_at: datetime | None = None,
        commit: bool = True,
    ) -> bool:
        """Persist an agent's rolling summary without bumping turn activity time."""
        stamp = updated_at if updated_at is not None else datetime.now(UTC)
        result = await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id, Agent.deleted_at.is_(None))
            .values(summary=summary, summary_updated_at=stamp)
            .execution_options(synchronize_session=False)
        )
        await commit_or_flush(self._session, commit=commit)
        return cast("CursorResult[Any]", result).rowcount > 0

    async def set_status(
        self,
        agent_id: str,
        user_id: str,
        *,
        status: str,
        merged_into_id: str | None = None,
        merged_context: str | None = None,
        commit: bool = True,
    ) -> Agent | None:
        """Owner-scoped status transition (``active`` / ``archived`` / ``merged``)."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        agent.status = status
        if status == "merged":
            agent.merged_into_id = merged_into_id
            if merged_context is not None:
                agent.merged_context = merged_context
        elif merged_into_id is not None or status == "active":
            agent.merged_into_id = merged_into_id
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def update(
        self,
        agent_id: str,
        *,
        user_id: str,
        name: str | object = _UNSET,
        purpose: str | object = _UNSET,
        summary: str | object = _UNSET,
        status: str | object = _UNSET,
        pinned: bool | object = _UNSET,
        folder_id: str | None | object = _UNSET,
        permission_axes: dict | object = _UNSET,
        assembly_id: str | None | object = _UNSET,
        model_override: dict | None | object = _UNSET,
        merged_into_id: str | None | object = _UNSET,
        merged_context: str | None | object = _UNSET,
        commit: bool = True,
    ) -> Agent | None:
        """Owner-scoped partial update of editable Agent columns."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        if name is not _UNSET:
            agent.name = cast("str", name)
        if purpose is not _UNSET:
            agent.purpose = cast("str", purpose)
        if summary is not _UNSET:
            agent.summary = cast("str", summary)
        if status is not _UNSET:
            agent.status = cast("str", status)
        if pinned is not _UNSET:
            agent.pinned = bool(pinned)
        if folder_id is not _UNSET:
            agent.folder_id = cast("str | None", folder_id)
        if permission_axes is not _UNSET:
            agent.permission_axes = cast("dict", permission_axes)
        if assembly_id is not _UNSET:
            agent.assembly_id = cast("str | None", assembly_id)
        if model_override is not _UNSET:
            agent.model_override = cast("dict | None", model_override)
        if merged_into_id is not _UNSET:
            agent.merged_into_id = cast("str | None", merged_into_id)
        if merged_context is not _UNSET:
            agent.merged_context = cast("str | None", merged_context)
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def touch_activity(self, agent_id: str, *, commit: bool = False) -> None:
        """Stamp ``updated_at`` to UTC now — the only writer of「最近活动」.

        Message ``create`` / ``upsert_assistant`` call this in the same unit-of-work
        (``commit=False``) so a user turn or assistant placeholder bumps the sidebar
        without an ORM ``onupdate`` firing on rename / pin / compact.
        """
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(updated_at=datetime.now(UTC))
        )
        await commit_or_flush(self._session, commit=commit)

    async def set_permission_axes(
        self,
        agent_id: str,
        *,
        user_id: str,
        permission_axes: dict,
        commit: bool = True,
    ) -> Agent | None:
        """Owner-scoped update of the agent permission axes. Returns None if missing."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        agent.permission_axes = permission_axes
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def _assembly_for_agent(self, agent: Agent) -> LlmModelProfile | None:
        if not agent.assembly_id:
            return None
        row = await self._session.get(LlmModelProfile, agent.assembly_id)
        if row is None or row.user_id != agent.user_id:
            return None
        return row

    async def _writable_assembly(
        self, agent: Agent, *, user_id: str
    ) -> LlmModelProfile | None:
        """Owned row this agent can write. Official recipes are not writable."""
        del user_id
        row = await self._assembly_for_agent(agent)
        if row is not None:
            return row
        from agentcore.llm.model_profiles import is_system_profile_id

        aid = agent.assembly_id
        if isinstance(aid, str) and is_system_profile_id(aid):
            from agentcore.assembly.recipes import OFFICIAL_READONLY
            from agentcore.core.errors import ValidationError

            raise ValidationError(OFFICIAL_READONLY)
        return None

    async def set_disabled_tools(
        self,
        agent_id: str,
        *,
        user_id: str,
        disabled: list[str],
        commit: bool = True,
    ) -> Agent | None:
        """Write the tool deny list on this agent's assembly."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        row = await self._writable_assembly(agent, user_id=user_id)
        if row is None:
            return None
        from agentcore.assembly.recipes import clear_recipe

        clear_recipe(row)
        row.disabled_tools = list(disabled)
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def set_omitted_projections(
        self,
        agent_id: str,
        *,
        user_id: str,
        omitted: list[str],
        commit: bool = True,
    ) -> Agent | None:
        """Write envelope omissions on this agent's assembly."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        row = await self._writable_assembly(agent, user_id=user_id)
        if row is None:
            return None
        from agentcore.assembly.recipes import clear_recipe

        clear_recipe(row)
        row.omitted_projections = list(omitted)
        await commit_or_flush(self._session, commit=commit)
        if commit:
            await self._session.refresh(agent)
        return agent

    async def set_model_profile(
        self,
        agent_id: str,
        assembly_id: str | None,
        *,
        user_id: str,
    ) -> Agent | None:
        """Point this agent at an assembly. None is not a live follow."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        agent.assembly_id = assembly_id
        await self._session.commit()
        await self._session.refresh(agent)
        return agent

    async def set_model_override(
        self,
        agent_id: str,
        model_override: dict | None,
        *,
        user_id: str,
    ) -> Agent | None:
        """Write this agent's model slots. None = inherit the assembly."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return None
        agent.model_override = model_override
        await self._session.commit()
        await self._session.refresh(agent)
        return agent

    async def reassign_model_profile_refs(
        self, user_id: str, profile_id: str, *, to_profile_id: str | None
    ) -> int:
        """Point agents on ``profile_id`` at ``to_profile_id``."""
        result = await self._session.execute(
            update(Agent)
            .where(
                Agent.user_id == user_id,
                Agent.assembly_id == profile_id,
            )
            .values(assembly_id=to_profile_id)
        )
        await self._session.commit()
        return int(cast("CursorResult[Any]", result).rowcount or 0)

    async def get_by_id(self, agent_id: str, *, user_id: str) -> Agent | None:
        """Owner-scoped fetch: an unknown id or another account's agent gets None → 404.

        ``user_id`` is mandatory so owner-scoping is the structural default rather than
        a caller convention (SEC-002). Trusted internal / admin callers that legitimately
        cross owners use :meth:`get_by_id_unscoped`.

        Non-UUID ids never hit Postgres (``id`` is ``PG_UUID``); treat as unknown.
        """
        if not is_uuid_id(agent_id):
            return None
        result = await self._session.execute(
            select(Agent).where(
                Agent.id == agent_id,
                Agent.deleted_at.is_(None),
                agent_visible_clause(user_id),
            )
        )
        return result.scalar_one_or_none()

    async def get_by_id_unscoped(
        self, agent_id: str, *, include_deleted: bool = False
    ) -> Agent | None:
        """Cross-owner fetch for trusted internal / admin callers — the turn pipeline,
        background consolidation/compaction, admin cross-user views — that operate on an
        already-authorized ``agent_id`` without a user in hand.

        The explicit ``_unscoped`` name keeps the un-scoped surface greppable and out of
        user-facing routes (SEC-002).
        """
        if not is_uuid_id(agent_id):
            return None
        cond = [Agent.id == agent_id]
        if not include_deleted:
            cond.append(Agent.deleted_at.is_(None))
        result = await self._session.execute(select(Agent).where(*cond))
        return result.scalar_one_or_none()

    async def get_folder_id(self, agent_id: str) -> str | None:
        """The agent's ``folder_id`` straight from the DB, bypassing the identity map."""
        result = await self._session.execute(
            select(Agent.folder_id).where(Agent.id == agent_id)
        )
        return result.scalar_one_or_none()

    async def list_by_user(
        self,
        user_id: str,
        *,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[Sequence[Agent], int]:
        """Paginated user-scoped agent list, newest activity first."""
        base_query = select(Agent).where(
            Agent.deleted_at.is_(None),
            Agent.mode.notin_(HIDDEN_AGENT_MODES),
            agent_visible_clause(user_id),
        )

        count_result = await self._session.execute(
            select(func.count()).select_from(base_query.subquery())
        )
        total = count_result.scalar_one()

        result = await self._session.execute(
            base_query.order_by(Agent.updated_at.desc()).limit(limit).offset(offset)
        )
        return result.scalars().all(), total

    async def list_admin(
        self,
        *,
        page: int = 1,
        page_size: int = 50,
        query: str | None = None,
        user_id: str | None = None,
        has_errors: bool | None = None,
        has_delegated: bool | None = None,
        include_deleted: bool = True,
        since: datetime | None = None,
        until: datetime | None = None,
        sort: str = "updated_at",
        order: str = "desc",
    ) -> tuple[Sequence[tuple[Agent, User | None]], int]:
        """Cross-user agent roster for the admin console.

        Excludes hidden handoff/standing host agents (same as the user sidebar).
        ``include_deleted`` controls soft-deleted agents; owner identity is always
        joined (tombstone accounts carry ``User.deleted_at``). Filters AND-combine.
        """
        cost_subq = (
            select(
                CostEvent.agent_id.label("agent_id"),
                _sum_int(CostEvent.cost_total_nano).label("cost_total"),
            )
            .where(CostEvent.agent_id.is_not(None))
            .group_by(CostEvent.agent_id)
            .subquery()
        )
        delegated_subq = (
            select(
                TurnMetricsRow.agent_id.label("agent_id"),
                func.sum(case((TurnMetricsRow.delegated.is_(True), 1), else_=0)).label(
                    "delegated_turns"
                ),
            )
            .group_by(TurnMetricsRow.agent_id)
            .subquery()
        )
        base = (
            select(Agent, User)
            .outerjoin(User, User.user_id == Agent.user_id)
            .outerjoin(cost_subq, cost_subq.c.agent_id == Agent.id)
            .outerjoin(delegated_subq, delegated_subq.c.agent_id == Agent.id)
            .where(Agent.mode.notin_(HIDDEN_AGENT_MODES))
        )
        if not include_deleted:
            base = base.where(Agent.deleted_at.is_(None))
        if user_id is not None:
            base = base.where(Agent.user_id == user_id)
        if query:
            base = base.where(Agent.name.ilike(_ilike_pattern(query)))
        if since is not None:
            base = base.where(Agent.updated_at >= since)
        if until is not None:
            base = base.where(Agent.updated_at <= until)
        if has_errors is True:
            error_ids = (
                select(TurnMetricsRow.agent_id)
                .where(TurnMetricsRow.status == "error")
                .distinct()
                .scalar_subquery()
            )
            base = base.where(Agent.id.in_(error_ids))
        elif has_errors is False:
            error_ids = (
                select(TurnMetricsRow.agent_id)
                .where(TurnMetricsRow.status == "error")
                .distinct()
                .scalar_subquery()
            )
            base = base.where(Agent.id.not_in(error_ids))
        if has_delegated is True:
            delegated_ids = (
                select(TurnMetricsRow.agent_id)
                .where(TurnMetricsRow.delegated.is_(True))
                .distinct()
                .scalar_subquery()
            )
            base = base.where(Agent.id.in_(delegated_ids))
        elif has_delegated is False:
            delegated_ids = (
                select(TurnMetricsRow.agent_id)
                .where(TurnMetricsRow.delegated.is_(True))
                .distinct()
                .scalar_subquery()
            )
            base = base.where(Agent.id.not_in(delegated_ids))

        count_result = await self._session.execute(
            select(func.count()).select_from(base.subquery())
        )
        total = count_result.scalar_one()

        if sort == "cost":
            sort_col = func.coalesce(cost_subq.c.cost_total, 0)
        elif sort == "delegated":
            sort_col = func.coalesce(delegated_subq.c.delegated_turns, 0)
        elif sort == "created_at":
            sort_col = Agent.created_at
        else:
            sort_col = Agent.updated_at
        order_by = sort_col.asc() if order == "asc" else sort_col.desc()
        offset = (page - 1) * page_size
        result = await self._session.execute(
            base.order_by(order_by).limit(page_size).offset(offset)
        )
        return result.all(), total

    async def search(
        self,
        user_id: str,
        query: str,
        *,
        limit: int,
        updated_after: datetime | None = None,
        folder_id: str | None = None,
        global_agents_only: bool = False,
        exclude_agent_id: str | None = None,
        match_message_body: bool = False,
    ) -> Sequence[Agent]:
        """Owner-scoped agent search (全局搜索 Tier 1 / 跨 Agent 日志工具).

        Default: ILIKE over ``name``. With ``match_message_body``, each parsed term
        must hit ``name`` or visible user/assistant ``content``. Newest-activity
        first, capped at ``limit``, excluding soft-deleted and hidden infra modes.
        """
        stmt = select(Agent).where(
            agent_visible_clause(user_id),
            Agent.deleted_at.is_(None),
            Agent.mode.notin_(HIDDEN_AGENT_MODES),
        )
        q = (query or "").strip()
        if match_message_body:
            terms = parse_agent_search_terms(q)
            if not terms:
                return []
            for term in terms:
                stmt = stmt.where(_name_or_visible_body_hit(term))
        elif q:
            stmt = stmt.where(Agent.name.ilike(_ilike_pattern(q)))
        if global_agents_only:
            stmt = stmt.where(Agent.folder_id.is_(None))
        if updated_after is not None:
            stmt = stmt.where(Agent.updated_at >= updated_after)
        if folder_id is not None:
            stmt = stmt.where(Agent.folder_id == folder_id)
        if exclude_agent_id:
            stmt = stmt.where(Agent.id != exclude_agent_id)
        result = await self._session.execute(
            stmt.order_by(Agent.updated_at.desc()).limit(limit)
        )
        return result.scalars().all()

    async def search_with_projections(
        self,
        user_id: str,
        query: str,
        *,
        limit: int,
        folder_id: str | None = None,
        global_agents_only: bool = False,
        exclude_agent_id: str | None = None,
        updated_after: datetime | None = None,
    ) -> list[dict]:
        """Like :meth:`search` but projects ``folder_name`` + ``message_count``.

        Returns plain dicts for agent-log tools (no ORM leakage into tool JSON).
        Terms must all match (name or visible user/assistant body). Empty /
        quotes-only query returns no rows.
        """
        if not parse_agent_search_terms(query):
            return []
        agents = list(
            await self.search(
                user_id,
                query,
                limit=limit,
                folder_id=folder_id,
                global_agents_only=global_agents_only,
                exclude_agent_id=exclude_agent_id,
                updated_after=updated_after,
                match_message_body=True,
            )
        )
        if not agents:
            return []
        folder_ids = {a.folder_id for a in agents if a.folder_id}
        folder_names: dict[str, str] = {}
        if folder_ids:
            fres = await self._session.execute(
                select(Folder.id, Folder.name).where(Folder.id.in_(folder_ids))
            )
            folder_names = {row[0]: row[1] for row in fres.all()}
        agent_ids = [a.id for a in agents]
        count_rows = await self._session.execute(
            select(Message.agent_id, func.count())
            .where(Message.agent_id.in_(agent_ids))
            .group_by(Message.agent_id)
        )
        counts = {row[0]: int(row[1]) for row in count_rows.all()}
        out: list[dict] = []
        for a in agents:
            out.append(
                {
                    "agent_id": a.id,
                    "name": (a.name or "").strip() or "未命名 Agent",
                    "purpose": a.purpose or "",
                    "summary": a.summary or "",
                    "status": a.status,
                    "is_master": a.is_master,
                    "folder_id": a.folder_id,
                    "folder_name": folder_names.get(a.folder_id) if a.folder_id else None,
                    "updated_at": a.updated_at.isoformat() if a.updated_at else None,
                    "message_count": int(counts.get(a.id, 0)),
                }
            )
        return out

    async def update_name(
        self, agent_id: str, name: str, *, user_id: str
    ) -> Agent | None:
        """Owner-scoped rename (user-facing). ``user_id`` mandatory (SEC-002)."""
        agent = await self.get_by_id(agent_id, user_id=user_id)
        return await self._write_name(agent, name)

    async def update_name_unscoped(self, agent_id: str, name: str) -> Agent | None:
        """Name write for trusted internal callers — post-turn auto-name minting —
        that hold an already-authorized ``agent_id`` without a user (SEC-002)."""
        agent = await self.get_by_id_unscoped(agent_id)
        return await self._write_name(agent, name)

    async def update_name_if_empty(self, agent_id: str, name: str) -> Agent | None:
        """Auto-mint write: only when the agent name is still empty.

        Closes the race with a user rename that lands between schedule and LLM return.
        Returns ``None`` when the row is missing or already named (no write).
        """
        agent = await self.get_by_id_unscoped(agent_id)
        if agent is None or (agent.name and str(agent.name).strip()):
            return None
        return await self._write_name(agent, name)

    async def _write_name(
        self,
        agent: Agent | None,
        name: str,
    ) -> Agent | None:
        if agent:
            agent.name = name
            await self._session.commit()
            await self._session.refresh(agent)
        return agent

    async def soft_delete(self, agent_id: str, *, user_id: str) -> bool:
        """Owner-scoped soft delete (user-facing, recoverable from 最近删除).

        ``user_id`` mandatory (SEC-002); account-wide deletion uses
        :meth:`soft_delete_all_for_user`. ``deleted_at`` is UTC-aware and
        ``updated_at`` self-assigns so restore preserves the real last-turn time.
        """
        agent = await self.get_by_id(agent_id, user_id=user_id)
        if not agent:
            return False
        if agent.user_id != user_id:
            from agentcore.db.repositories.folders import FolderRepository

            folder = (
                await FolderRepository(self._session).get_by_id_unscoped(agent.folder_id)
                if agent.folder_id
                else None
            )
            if folder is None or folder.user_id != user_id:
                return False
        await self._session.execute(
            delete(TurnQueueItem).where(TurnQueueItem.agent_id == agent_id)
        )
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(deleted_at=datetime.now(UTC), updated_at=Agent.updated_at)
            .execution_options(synchronize_session=False)
        )
        await self._session.commit()
        _drop_turn_queue_memory([agent_id])
        return True

    async def soft_delete_all_for_user(self, user_id: str) -> int:
        """Soft-delete every live agent owned by a user (账户注销级联)."""
        ids_result = await self._session.execute(
            select(Agent.id).where(
                Agent.user_id == user_id,
                Agent.deleted_at.is_(None),
            )
        )
        agent_ids = list(ids_result.scalars().all())
        if not agent_ids:
            return 0
        await self._session.execute(
            delete(TurnQueueItem).where(TurnQueueItem.agent_id.in_(agent_ids))
        )
        result = await self._session.execute(
            update(Agent)
            .where(Agent.id.in_(agent_ids))
            .values(deleted_at=datetime.now(UTC))
        )
        await self._session.commit()
        _drop_turn_queue_memory(agent_ids)
        return int(cast("CursorResult[Any]", result).rowcount or 0)

    async def get_deleted_by_id(self, agent_id: str, *, user_id: str) -> Agent | None:
        """One soft-deleted agent regardless of retention window (owner-scoped)."""
        result = await self._session.execute(
            select(Agent).where(
                Agent.id == agent_id,
                agent_deleted_visible_clause(user_id),
                Agent.deleted_at.is_not(None),
                Agent.mode.notin_(HIDDEN_AGENT_MODES),
            )
        )
        return result.scalar_one_or_none()

    async def restore(
        self, agent_id: str, *, user_id: str, not_before: datetime
    ) -> Agent | None:
        """Un-delete an agent; ``None`` when nothing was restorable."""
        visible = await self.get_deleted_by_id(agent_id, user_id=user_id)
        if visible is None:
            return None
        result = await self._session.execute(
            update(Agent)
            .where(
                Agent.id == agent_id,
                Agent.deleted_at.is_not(None),
                Agent.deleted_at > not_before,
                Agent.mode.notin_(HIDDEN_AGENT_MODES),
            )
            .values(deleted_at=None, updated_at=Agent.updated_at)
            .execution_options(synchronize_session=False)
        )
        if cast("CursorResult[Any]", result).rowcount != 1:
            return None
        await self._session.commit()
        refreshed = await self._session.execute(
            select(Agent)
            .where(Agent.id == agent_id)
            .execution_options(populate_existing=True)
        )
        return refreshed.scalar_one_or_none()

    async def list_purgeable(self, *, before: datetime, limit: int) -> Sequence[Agent]:
        """Soft-deleted agents whose ``deleted_at`` is at/older than ``before``."""
        result = await self._session.execute(
            select(Agent)
            .where(
                Agent.deleted_at.is_not(None),
                Agent.deleted_at <= before,
            )
            .order_by(Agent.deleted_at.asc())
            .limit(limit)
        )
        return result.scalars().all()

    async def list_ids_by_folder(self, folder_id: str, *, user_id: str) -> list[str]:
        """Every non-hidden agent filed in ``folder_id`` (live, archived, or soft-deleted)."""
        del user_id
        result = await self._session.execute(
            select(Agent.id).where(
                Agent.folder_id == folder_id,
                Agent.mode.notin_(HIDDEN_AGENT_MODES),
            )
        )
        return list(result.scalars().all())

    async def hard_delete(self, agent_id: str) -> None:
        """Physically remove an agent.

        Composition rows go with the agent via ``ON DELETE CASCADE``.
        ``turn_stream_state`` has no ``agent_id``, so it is deleted while the
        messages still exist. Agent-scoped ledger rows are deleted here; the
        ledger has no cascade (账号注销保留账本).
        """
        await delete_stream_state_for_agent(self._session, agent_id)
        await self._session.execute(
            delete(CostCall).where(CostCall.agent_id == agent_id)
        )
        await self._session.execute(
            delete(CostEvent).where(CostEvent.agent_id == agent_id)
        )
        await self._session.execute(delete(Agent).where(Agent.id == agent_id))
        await self._session.commit()
        _drop_turn_queue_memory([agent_id])

    async def set_compaction(
        self,
        agent_id: str,
        *,
        summary: str,
        compacted_through: datetime,
        input_tokens: int | None,
    ) -> None:
        """Persist the rolling compaction summary + its watermark."""
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(
                compaction_summary=summary,
                compacted_through=compacted_through,
                compaction_input_tokens=input_tokens,
            )
        )
        await self._session.commit()

    async def apply_context_cut(
        self,
        agent_id: str,
        *,
        summary: str,
        compacted_through: datetime,
        undo: dict,
    ) -> None:
        """Write a user context cut. Leaves ``compaction_input_tokens`` and ``updated_at``."""
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(
                compaction_summary=summary,
                compacted_through=compacted_through,
                context_cut_undo=undo,
            )
        )
        await self._session.commit()

    async def restore_context_cut(
        self,
        agent_id: str,
        *,
        summary: str | None,
        compacted_through: datetime | None,
        input_tokens: int | None,
    ) -> None:
        """Put compaction back to the snapshot taken before the latest cut."""
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(
                compaction_summary=summary,
                compacted_through=compacted_through,
                compaction_input_tokens=input_tokens,
                context_cut_undo=None,
            )
        )
        await self._session.commit()

    async def list_all_by_user(self, user_id: str) -> Sequence[Agent]:
        """Every live agent in a live container, newest activity first."""
        result = await self._session.execute(
            select(Agent)
            .where(
                Agent.deleted_at.is_(None),
                Agent.mode.notin_(HIDDEN_AGENT_MODES),
                agent_in_live_container_clause(user_id),
            )
            .order_by(Agent.updated_at.desc())
        )
        return result.scalars().all()

    async def list_live_names(self, user_id: str) -> list[str]:
        """Non-empty names of the same live set as :meth:`list_all_by_user`."""
        return [
            name
            for agent in await self.list_all_by_user(user_id)
            if (name := (agent.name or "").strip())
        ]

    async def set_local_binding(
        self, agent_id: str, *, root_id: str | None, subpath: str | None = None
    ) -> None:
        """Set the agent's scratch workspace local binding."""
        await self._session.execute(
            update(Agent)
            .where(Agent.id == agent_id)
            .values(local_root_id=root_id, local_subpath=subpath)
        )
        await self._session.commit()

    async def set_auto_desk_folder_id(
        self,
        agent_id: str,
        folder_id: str,
        *,
        user_id: str,
    ) -> tuple[str | None, bool]:
        """Atomically persist bare-agent auto cloud desk id (never touches birth ``folder_id``).

        Conditional first-write: ``UPDATE … WHERE auto_desk_folder_id IS NULL`` so
        concurrent mints cannot overwrite each other.
        """
        cleaned = folder_id.strip() if isinstance(folder_id, str) else ""
        if not cleaned:
            return None, False
        result = await self._session.execute(
            update(Agent)
            .where(
                Agent.id == agent_id,
                Agent.user_id == user_id,
                Agent.deleted_at.is_(None),
                Agent.auto_desk_folder_id.is_(None),
            )
            .values(auto_desk_folder_id=cleaned)
            .returning(Agent.auto_desk_folder_id)
        )
        written = result.scalar_one_or_none()
        if written is not None:
            await self._session.commit()
            return cleaned, True

        await self._session.commit()
        existing = await self._session.execute(
            select(Agent.auto_desk_folder_id).where(
                Agent.id == agent_id,
                Agent.user_id == user_id,
                Agent.deleted_at.is_(None),
            )
        )
        raw = existing.scalar_one_or_none()
        if isinstance(raw, str) and raw.strip():
            return raw.strip(), False
        return None, False

    async def clear_auto_desk_folder_id(
        self,
        agent_id: str,
        *,
        user_id: str,
        expected_folder_id: str,
    ) -> bool:
        """Clear ``auto_desk_folder_id`` when it still matches ``expected_folder_id``."""
        expected = (
            expected_folder_id.strip()
            if isinstance(expected_folder_id, str)
            else ""
        )
        if not expected:
            return False
        result = await self._session.execute(
            update(Agent)
            .where(
                Agent.id == agent_id,
                Agent.user_id == user_id,
                Agent.deleted_at.is_(None),
                Agent.auto_desk_folder_id == expected,
            )
            .values(auto_desk_folder_id=None)
        )
        await self._session.commit()
        return (cast("CursorResult[Any]", result).rowcount or 0) > 0
