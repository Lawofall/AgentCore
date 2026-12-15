"""Cost ledger data access — one table, reads that aggregate it.

``cost_calls`` is both the billing authority and the only ledger table. The
per-run product view (工资单 / 仪表盘 / 配额) is a ``GROUP BY run_id`` over those
rows, computed at read time — there is no second copy to keep in sync, so no
materialization step and no "details landed but the rollup didn't" window.

Writes go through the shared Postgres ``cost_ledger_outbox``
(:class:`~agentcore.billing.cost_ledger_queue.CostLedgerQueue`) for at-least-once
durability; the outbox sinks straight into ``cost_calls``.
"""

from collections.abc import Sequence
from datetime import datetime
from typing import Literal

from sqlalchemy import distinct, func, or_, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from agentcore.core.types import new_id
from agentcore.costing import RunCost, run_cost_from_calls
from agentcore.db.models import Agent, CostCall, User
from agentcore.llm.pricing import CURRENCY_CNY

from ._base import _json_int, _sum_int

CredentialSourceApi = Literal["user", "platform"]

_ASSIST_TITLE = "AI 改写"
_UNNAMED_AGENT = "未命名 Agent"
_DELETED_AGENT = "已删除的 Agent"

# Suffix that marks a summary row — a run billed as one lump with no per-call
# detail (e.g. ``role=vision`` 读图, priced onto the turn sink instead of through
# ``log_llm_call`` metering). Distinct from a real ``call_id`` so a run can never
# carry both a summary and details (``reconcile`` skips runs that already do).
_SUMMARY_CALL_SUFFIX = "#summary"


def _activity_title(
    *,
    agent_id: str | None,
    stored_name: str | None,
    persona: str | None,
) -> str:
    if agent_id is None:
        label = (persona or "").strip()
        return label or _ASSIST_TITLE
    if stored_name is None:
        return _DELETED_AGENT
    name = stored_name.strip()
    return name or _UNNAMED_AGENT


def _call_payload(row: CostCall) -> dict:
    """Map a ``CostCall`` ORM row to the dict ``run_cost_from_calls`` folds."""
    return {
        "call_id": row.call_id,
        "run_id": row.run_id,
        "parent_run_id": row.parent_run_id,
        "agent_id": row.agent_id,
        "role": row.role,
        "persona": row.persona,
        "model": row.model,
        "tokens": row.tokens or {},
        "cost": row.cost or {},
        "cost_total_nano": int(row.cost_total_nano or 0),
        "currency": row.currency or CURRENCY_CNY,
        "duration_ms": int(row.duration_ms or 0),
    }


def _call_row_values(
    *,
    user_id: str,
    agent_id: str | None,
    message_id: str | None,
    calls: Sequence[dict],
    trace_id: str | None,
) -> list[dict]:
    return [
        {
            "id": new_id(),
            "user_id": user_id,
            "agent_id": agent_id or None,
            "message_id": message_id,
            "call_id": c["call_id"],
            "run_id": c["run_id"],
            "parent_run_id": c.get("parent_run_id"),
            "actor_id": c.get("actor_id"),
            "role": c.get("role", "member"),
            "persona": (str(c["persona"]).strip() if c.get("persona") else None),
            "model": c.get("model", ""),
            "tokens": c.get("tokens") or {},
            "cost": c.get("cost") or {},
            "cost_total_nano": int(c.get("cost_total_nano", 0)),
            "currency": c.get("currency", CURRENCY_CNY),
            "duration_ms": int(c.get("duration_ms", 0)),
            "trace_id": trace_id,
            "platform_credential_id": (
                str(c["platform_credential_id"]).strip()
                if c.get("platform_credential_id")
                else None
            ),
        }
        for c in calls
    ]


def _fold_call_models_and_source(
    rows: Sequence[CostCall],
) -> tuple[list[str], CredentialSourceApi | None]:
    """Dedupe models (first-seen) + fold credential_source from cost JSONB.

    No rows → ``([], None)``. Rows present with missing ``credential_source`` key →
    ``platform`` (ledger ``split_cost`` default). ``vendor`` coerces to ``platform``
    for the admin API surface (``user|platform|null``). Mixed → ``user`` if any
    call is user, else ``platform``.
    """
    if not rows:
        return [], None
    models: list[str] = []
    seen: set[str] = set()
    any_user = False
    for row in rows:
        model = (row.model or "").strip()
        if model and model not in seen:
            seen.add(model)
            models.append(model)
        raw = (row.cost or {}).get("credential_source") or "platform"
        if str(raw) == "user":
            any_user = True
    return models, ("user" if any_user else "platform")


class CostLedgerRepository:
    """Append-only call ledger — the single source for spend and tokens.

    Every product read (payroll / dashboard / quota / admin) aggregates
    ``cost_calls``: per-run rows are folded in Python (:func:`run_cost_from_calls`)
    or in SQL (window SUMs). There is no materialized rollup table.

    ``agent_id`` is optional on every write: an account-level chrome call
    (AI 改写, ``role=assist``) belongs to no agent and is
    written with NULL. The account-window reads below (which is what 用量页 /
    仪表盘 use) therefore include it, while the
    agent-scoped and per-message reads exclude it by construction.
    """

    def __init__(self, session: AsyncSession):
        self._session = session

    async def record_calls(
        self,
        *,
        user_id: str,
        agent_id: str | None,
        message_id: str | None,
        calls: Sequence[dict],
        trace_id: str | None = None,
    ) -> int:
        """Append per-call detail rows; idempotent by ``call_id``."""
        if not calls:
            return 0
        rows = _call_row_values(
            user_id=user_id,
            agent_id=agent_id,
            message_id=message_id,
            calls=calls,
            trace_id=trace_id,
        )
        stmt = pg_insert(CostCall).values(rows).on_conflict_do_nothing(
            index_elements=["call_id"]
        )
        result = await self._session.execute(stmt)
        written = result.rowcount or 0
        await self._session.commit()
        return written

    async def record_run_summaries(
        self,
        *,
        user_id: str,
        agent_id: str | None,
        message_id: str | None,
        runs: Sequence[dict],
        trace_id: str | None = None,
    ) -> int:
        """Append one summary line per run that has no per-call detail.

        Vision 读图 / any run priced as a single lump by the turn fold never
        passes through ``log_llm_call`` metering, so without this its spend would
        vanish. It lands as a ``call_id`` ending in ``#summary`` — the caller
        (``reconcile``) only passes run ids with no rows, so the two can never
        double-count the same run.
        """
        if not runs:
            return 0
        calls = [
            {
                "call_id": f"{r['run_id']}{_SUMMARY_CALL_SUFFIX}",
                "run_id": r["run_id"],
                "parent_run_id": r.get("parent_run_id"),
                "actor_id": r.get("actor_id"),
                "role": r.get("role", "member"),
                "persona": r.get("persona"),
                "model": r.get("model", ""),
                "tokens": r.get("tokens") or {},
                "cost": r.get("cost") or {},
                "cost_total_nano": int(r.get("cost_total_nano", 0)),
                "currency": r.get("currency", CURRENCY_CNY),
                "duration_ms": int(r.get("duration_ms", 0)),
            }
            for r in runs
            if r.get("run_id")
        ]
        if not calls:
            return 0
        rows = _call_row_values(
            user_id=user_id,
            agent_id=agent_id,
            message_id=message_id,
            calls=calls,
            trace_id=trace_id,
        )
        stmt = pg_insert(CostCall).values(rows).on_conflict_do_nothing(
            index_elements=["call_id"]
        )
        result = await self._session.execute(stmt)
        written = result.rowcount or 0
        await self._session.commit()
        return written

    async def list_for_message(self, message_id: str, *, user_id: str) -> list[RunCost]:
        """The per-run rows for one assistant turn — the team payroll (工资单).

        Reads the turn's call details and folds each ``run_id`` into one row.
        Scoped by ``user_id`` so a non-owner gets an empty list (never another
        user's spend, and no message-existence leak). Off-turn and account-level
        rows carry ``message_id = NULL`` and so never land on any payroll.

        Root runs head the list (their ``parent_run_id`` is NULL), then the rest
        keep call-time order — so the captain opens the payroll and workers /
        revisions follow in the order they started.
        """
        result = await self._session.execute(
            select(CostCall)
            .where(CostCall.message_id == message_id, CostCall.user_id == user_id)
            .order_by(CostCall.created_at.asc(), CostCall.call_id.asc())
        )
        by_run: dict[str, list[dict]] = {}
        for row in result.scalars().all():
            by_run.setdefault(row.run_id, []).append(_call_payload(row))
        runs: list[RunCost] = []
        for calls in by_run.values():
            agg = run_cost_from_calls(calls)
            if agg is not None:
                runs.append(agg)
        # Stable: roots first, everything else keeps its first-call order.
        runs.sort(key=lambda r: r.parent_run_id is not None)
        return runs

    async def _aggregate(self, *conditions: ColumnElement) -> dict:
        """SUM tokens/cost/calls + distinct-turn count over the given filter.

        One round-trip returns the whole rollup the cost endpoints need. Token
        and cost-breakdown components live in JSONB (summed via cast); the total
        uses the redundant ``cost_total_nano`` scalar column (precise, and
        index-friendly for the account window). ``calls`` is a plain ``COUNT(*)``
        — one row per LLM call, which is what the per-run ``rounds`` used to sum
        to. ``turns`` counts distinct ``message_id`` — the「请求/回合」proxy for the
        conversation total + quota; NULL is ignored, so off-turn and account-level
        rows add their money and tokens without inflating the request count.

        Unbilled (BYOK) rows price to zero at their source, so they add their
        tokens here and no money — no per-row case() needed.
        """
        stmt = select(
            _sum_int(_json_int(CostCall.tokens, "input")).label("t_input"),
            _sum_int(_json_int(CostCall.tokens, "output")).label("t_output"),
            _sum_int(_json_int(CostCall.tokens, "reasoning")).label("t_reasoning"),
            _sum_int(_json_int(CostCall.tokens, "cache_hit")).label("t_cache_hit"),
            _sum_int(_json_int(CostCall.tokens, "cache_miss")).label("t_cache_miss"),
            _sum_int(_json_int(CostCall.cost, "input")).label("c_input"),
            _sum_int(_json_int(CostCall.cost, "cached")).label("c_cached"),
            _sum_int(_json_int(CostCall.cost, "output")).label("c_output"),
            _sum_int(CostCall.cost_total_nano).label("c_total"),
            # The bucket's currency, read off the rows. One price book → one currency.
            func.max(CostCall.currency).label("c_currency"),
            func.count().label("calls"),
            func.count(distinct(CostCall.message_id)).label("turns"),
        ).where(*conditions)
        row = (await self._session.execute(stmt)).one()
        return {
            "usage": {
                "input": int(row.t_input),
                "output": int(row.t_output),
                "reasoning": int(row.t_reasoning),
                "cache_hit": int(row.t_cache_hit),
                "cache_miss": int(row.t_cache_miss),
            },
            "cost": {
                "input": int(row.c_input),
                "cached": int(row.c_cached),
                "output": int(row.c_output),
                "total": int(row.c_total),
                "currency": str(row.c_currency or CURRENCY_CNY),
                "pricing_source": "curated",
            },
            "rounds": int(row.calls),
            "turns": int(row.turns),
        }

    async def aggregate_for_agent(self, agent_id: str, *, user_id: str) -> dict:
        """Cumulative spend for one agent (Agent 累计).

        Account-level rows (NULL agent) are excluded by the equality
        filter — they belong to no agent, so no agent may claim
        them. Their money shows on the account windows below instead.
        """
        return await self._aggregate(
            CostCall.agent_id == agent_id,
            CostCall.user_id == user_id,
        )

    async def aggregate_for_window(self, *, user_id: str | None = None, since: datetime) -> dict:
        """Spend since a cutoff. ``user_id`` scopes to one account (account dashboard
        today / month window, hits ``ix_cost_calls_user_created``); ``None``
        aggregates platform-wide (admin 全站用量看板 — every account).

        Deliberately unfiltered on ``agent_id``: this is the account's
        total, so it must include account-level rows (AI 改写)
        as well as every agent's. Same query backs the 用量页 window, so
        the meter and the ledger never diverge.
        """
        conditions: list[ColumnElement] = [CostCall.created_at >= since]
        if user_id is not None:
            conditions.append(CostCall.user_id == user_id)
        return await self._aggregate(*conditions)

    async def aggregate_by_model_for_window(
        self, *, user_id: str | None = None, since: datetime
    ) -> list[dict]:
        """Per-model call spend since a cutoff (各模型调用次数 / tokens / 成本).

        ``GROUP BY model`` over the call rows, so a multi-model run attributes
        each call to its own model. ``user_id`` scopes to one
        account; ``None`` is platform-wide (admin 全站看板). Account-level calls
        are included (a window total, not a conversation one).
        """
        total = _sum_int(CostCall.cost_total_nano)
        tokens_per_call = (
            func.coalesce(_json_int(CostCall.tokens, "input"), 0)
            + func.coalesce(_json_int(CostCall.tokens, "output"), 0)
            + func.coalesce(_json_int(CostCall.tokens, "reasoning"), 0)
        )
        calls = func.count().label("calls")
        conditions: list[ColumnElement] = [CostCall.created_at >= since]
        if user_id is not None:
            conditions.append(CostCall.user_id == user_id)
        stmt = (
            select(
                CostCall.model.label("model"),
                calls,
                _sum_int(tokens_per_call).label("tokens_total"),
                total.label("c_total"),
            )
            .where(*conditions)
            .group_by(CostCall.model)
            .order_by(total.desc(), calls.desc())
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            {
                "model": row.model,
                "calls": int(row.calls),
                "tokens_total": int(row.tokens_total),
                "cost_total": int(row.c_total),
            }
            for row in rows
        ]

    async def aggregate_activity_for_window(
        self,
        *,
        user_id: str,
        since: datetime,
        model: str | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> dict:
        """Agent-level spend in a window — the account usage activity list.

        One row per ``agent_id`` (NULL = account-level AI 改写, grouped
        together). A multi-agent turn stays one line per agent and a
        ``model`` filter slices both counts and money the same way.
        Ordered by last spend descending. Names join ``agents`` on
        ``(id, user_id)`` so a stray id cannot leak another account's name.
        """
        conditions: list[ColumnElement] = [
            CostCall.user_id == user_id,
            CostCall.created_at >= since,
        ]
        if model:
            conditions.append(CostCall.model == model)

        grouped = (
            select(
                CostCall.agent_id.label("agent_id"),
                _sum_int(_json_int(CostCall.tokens, "input")).label("t_input"),
                _sum_int(_json_int(CostCall.tokens, "output")).label("t_output"),
                _sum_int(_json_int(CostCall.tokens, "reasoning")).label("t_reasoning"),
                _sum_int(_json_int(CostCall.tokens, "cache_hit")).label("t_cache_hit"),
                _sum_int(_json_int(CostCall.tokens, "cache_miss")).label("t_cache_miss"),
                _sum_int(_json_int(CostCall.cost, "input")).label("c_input"),
                _sum_int(_json_int(CostCall.cost, "cached")).label("c_cached"),
                _sum_int(_json_int(CostCall.cost, "output")).label("c_output"),
                _sum_int(CostCall.cost_total_nano).label("c_total"),
                func.max(CostCall.currency).label("c_currency"),
                func.count(distinct(CostCall.message_id)).label("turns"),
                func.max(CostCall.created_at).label("last_at"),
                func.max(CostCall.persona).label("persona"),
            )
            .where(*conditions)
            .group_by(CostCall.agent_id)
        )
        grouped_sq = grouped.subquery()
        totals_row = (
            await self._session.execute(
                select(
                    func.count().label("n"),
                    _sum_int(grouped_sq.c.t_input).label("t_input"),
                    _sum_int(grouped_sq.c.t_output).label("t_output"),
                    _sum_int(grouped_sq.c.t_reasoning).label("t_reasoning"),
                    _sum_int(grouped_sq.c.t_cache_hit).label("t_cache_hit"),
                    _sum_int(grouped_sq.c.t_cache_miss).label("t_cache_miss"),
                    _sum_int(grouped_sq.c.c_input).label("c_input"),
                    _sum_int(grouped_sq.c.c_cached).label("c_cached"),
                    _sum_int(grouped_sq.c.c_output).label("c_output"),
                    _sum_int(grouped_sq.c.c_total).label("c_total"),
                    func.max(grouped_sq.c.c_currency).label("c_currency"),
                ).select_from(grouped_sq)
            )
        ).one()
        total = int(totals_row.n)
        page_stmt = (
            grouped.order_by(
                func.max(CostCall.created_at).desc(),
                CostCall.agent_id.desc().nulls_last(),
            )
            .limit(limit)
            .offset(offset)
        )
        page = (await self._session.execute(page_stmt)).all()
        names = await self._activity_names(
            user_id, [row.agent_id for row in page]
        )
        models_by_agent = (
            {row.agent_id: [model] for row in page}
            if model
            else await self._activity_models(
                user_id, since, [row.agent_id for row in page]
            )
        )
        items = [
            {
                "agent_id": row.agent_id,
                "kind": "assist" if row.agent_id is None else "agent",
                "title": _activity_title(
                    agent_id=row.agent_id,
                    stored_name=names.get(row.agent_id),
                    persona=row.persona,
                ),
                "deleted": bool(
                    row.agent_id is not None
                    and row.agent_id not in names
                ),
                "models": models_by_agent.get(row.agent_id, []),
                "usage": {
                    "input": int(row.t_input),
                    "output": int(row.t_output),
                    "reasoning": int(row.t_reasoning),
                    "cache_hit": int(row.t_cache_hit),
                    "cache_miss": int(row.t_cache_miss),
                },
                "cost": {
                    "input": int(row.c_input),
                    "cached": int(row.c_cached),
                    "output": int(row.c_output),
                    "total": int(row.c_total),
                    "currency": str(row.c_currency or CURRENCY_CNY),
                    "pricing_source": "curated",
                },
                "last_at": row.last_at,
                "turns": int(row.turns),
            }
            for row in page
        ]
        return {
            "items": items,
            "total": total,
            "usage": {
                "input": int(totals_row.t_input),
                "output": int(totals_row.t_output),
                "reasoning": int(totals_row.t_reasoning),
                "cache_hit": int(totals_row.t_cache_hit),
                "cache_miss": int(totals_row.t_cache_miss),
            },
            "cost": {
                "input": int(totals_row.c_input),
                "cached": int(totals_row.c_cached),
                "output": int(totals_row.c_output),
                "total": int(totals_row.c_total),
                "currency": str(totals_row.c_currency or CURRENCY_CNY),
                "pricing_source": "curated",
            },
        }

    async def _activity_names(
        self, user_id: str, agent_ids: list[str | None]
    ) -> dict[str, str]:
        ids = [aid for aid in agent_ids if aid]
        if not ids:
            return {}
        rows = (
            await self._session.execute(
                select(Agent.id, Agent.name).where(
                    Agent.user_id == user_id,
                    Agent.id.in_(ids),
                )
            )
        ).all()
        return {row.id: str(row.name or "") for row in rows}

    async def _activity_models(
        self,
        user_id: str,
        since: datetime,
        agent_ids: list[str | None],
    ) -> dict[str | None, list[str]]:
        if not agent_ids:
            return {}
        ids = [aid for aid in agent_ids if aid]
        want_assist = any(aid is None for aid in agent_ids)
        id_cond: list[ColumnElement] = []
        if ids:
            id_cond.append(CostCall.agent_id.in_(ids))
        if want_assist:
            id_cond.append(CostCall.agent_id.is_(None))
        if not id_cond:
            return {}
        rows = (
            await self._session.execute(
                select(
                    CostCall.agent_id,
                    CostCall.model,
                    func.min(CostCall.created_at).label("first_at"),
                )
                .where(
                    CostCall.user_id == user_id,
                    CostCall.created_at >= since,
                    or_(*id_cond),
                )
                .group_by(CostCall.agent_id, CostCall.model)
                .order_by(func.min(CostCall.created_at).asc())
            )
        ).all()
        by_agent: dict[str | None, list[str]] = {}
        for row in rows:
            model = (row.model or "").strip()
            if not model:
                continue
            by_agent.setdefault(row.agent_id, []).append(model)
        return by_agent

    async def aggregate_daily_for_window(
        self, *, user_id: str | None = None, since: datetime
    ) -> dict[str, int]:
        """Daily spend (UTC days) since a cutoff — the dashboard trend sparkline.

        Groups the window into UTC calendar days and SUMs ``cost_total_nano`` per
        day, returning an ``{iso_date: nano_total}`` map (only days that had rows).
        The caller zero-fills the absent days so the series is a fixed length
        (account dashboard 30 days; admin 看板 7). The day key is computed in UTC
        (``created_at AT TIME ZONE 'UTC'``) to match the account window
        boundaries. ``user_id`` scopes to one account (hits
        ``ix_cost_calls_user_created``); ``None`` is platform-wide (admin 看板).
        """
        day = func.date_trunc("day", func.timezone("UTC", CostCall.created_at))
        conditions: list[ColumnElement] = [CostCall.created_at >= since]
        if user_id is not None:
            conditions.append(CostCall.user_id == user_id)
        stmt = (
            select(
                day.label("day"),
                _sum_int(CostCall.cost_total_nano).label("c_total"),
            )
            .where(*conditions)
            .group_by(day)
        )
        rows = (await self._session.execute(stmt)).all()
        return {row.day.date().isoformat(): int(row.c_total) for row in rows}

    async def aggregate_by_user_for_window(self, *, since: datetime, limit: int = 20) -> list[dict]:
        """Per-user spend since a cutoff — the platform 工资单 by user (admin 全站看板).

        Groups the (platform-wide) window by ``user_id`` and SUMs the scalar
        ``cost_total_nano`` plus a distinct-turn count, joining ``users`` for the
        display identity. Only accounts that actually spent (>0) are returned,
        ordered by spend desc and capped at ``limit`` (Top spenders) — no user
        filter, this is the whole platform. Money is integer nano-CNY; clients
        format ¥ as ``cost_total / 1e9``.

        The ``users`` join is on ``user_id``, which every ledger row carries, so
        account-level rows count toward their owner's total here too.
        """
        total = _sum_int(CostCall.cost_total_nano)
        stmt = (
            select(
                CostCall.user_id.label("user_id"),
                User.email.label("email"),
                User.display_name.label("display_name"),
                total.label("c_total"),
                func.count(distinct(CostCall.message_id)).label("turns"),
            )
            .join(User, User.user_id == CostCall.user_id)
            .where(CostCall.created_at >= since)
            .group_by(CostCall.user_id, User.email, User.display_name)
            .having(total > 0)
            .order_by(total.desc())
            .limit(limit)
        )
        rows = (await self._session.execute(stmt)).all()
        return [
            {
                "user_id": row.user_id,
                "email": row.email,
                "display_name": row.display_name,
                "cost_total": int(row.c_total),
                "turns": int(row.turns),
            }
            for row in rows
        ]

    async def aggregate_cost_by_message_for_agent(
        self, agent_id: str
    ) -> dict[str, int]:
        """Per-turn spend for one agent, keyed by ``message_id`` (会话复盘).

        Groups the agent's call rows by the assistant turn they belong to
        (``message_id``) and SUMs the scalar ``cost_total_nano``. Off-turn rows
        (标题/记忆, ``message_id`` NULL) are excluded — they belong to no turn. The
        admin 复盘 view attaches each turn's ¥ from this map (``nano / 1e9``; no FX).
        """
        stmt = (
            select(
                CostCall.message_id.label("message_id"),
                _sum_int(CostCall.cost_total_nano).label("c_total"),
            )
            .where(
                CostCall.agent_id == agent_id,
                CostCall.message_id.is_not(None),
            )
            .group_by(CostCall.message_id)
        )
        rows = (await self._session.execute(stmt)).all()
        return {row.message_id: int(row.c_total) for row in rows}

    async def models_and_source_by_message_for_agent(
        self, agent_id: str
    ) -> dict[str, tuple[list[str], CredentialSourceApi | None]]:
        """Per-message models + credential_source (会话复盘).

        Groups call rows by ``message_id`` (NULL / off-turn excluded). Models are
        distinct first-seen; credential_source folds per ``_fold_call_models_and_source``.
        """
        result = await self._session.execute(
            select(CostCall)
            .where(
                CostCall.agent_id == agent_id,
                CostCall.message_id.is_not(None),
            )
            .order_by(CostCall.created_at.asc())
        )
        by_message: dict[str, list[CostCall]] = {}
        for row in result.scalars().all():
            mid = row.message_id
            if mid is None:
                continue
            by_message.setdefault(mid, []).append(row)
        return {mid: _fold_call_models_and_source(calls) for mid, calls in by_message.items()}

    async def models_and_source_by_trace(
        self, trace_ids: Sequence[str]
    ) -> dict[str, tuple[list[str], CredentialSourceApi | None]]:
        """Per-``trace_id`` models + credential_source (回合列表).

        ``turn_metrics.turn_id`` ≠ assistant ``message_id`` — join cost by trace only.
        """
        ids = [t for t in dict.fromkeys(trace_ids) if t]
        if not ids:
            return {}
        result = await self._session.execute(
            select(CostCall).where(CostCall.trace_id.in_(ids)).order_by(CostCall.created_at.asc())
        )
        by_trace: dict[str, list[CostCall]] = {}
        for row in result.scalars().all():
            tid = row.trace_id
            if not tid:
                continue
            by_trace.setdefault(tid, []).append(row)
        return {tid: _fold_call_models_and_source(calls) for tid, calls in by_trace.items()}

    async def aggregate_cost_by_agents(
        self, agent_ids: Sequence[str]
    ) -> dict[str, int]:
        """All-time spend per agent, keyed by ``agent_id`` (admin roster).

        One GROUP BY over the given ids so the admin roster enriches each row without
        an N+1. Ids with no ledger rows are absent (callers default to 0).
        Account-level rows (NULL agent) can never match an id in the list.
        """
        if not agent_ids:
            return {}
        stmt = (
            select(
                CostCall.agent_id.label("agent_id"),
                _sum_int(CostCall.cost_total_nano).label("c_total"),
            )
            .where(CostCall.agent_id.in_(agent_ids))
            .group_by(CostCall.agent_id)
        )
        rows = (await self._session.execute(stmt)).all()
        return {row.agent_id: int(row.c_total) for row in rows}
