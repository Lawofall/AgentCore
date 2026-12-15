"""Cost & usage observability endpoints (单回合工资单 + 对话累计 + 账户仪表盘).

组团时单回合花销按 Agent/角色拆开（工资单）；账户仪表盘给窗口总额 / 趋势 /
按模型构成；活动列表按对话一行。

All reads are scoped to the authenticated user via ``cost_calls.user_id``, so a
non-owner can never read another user's spend (IDOR-safe) — the message /
conversation endpoints additionally 404 or return empty rather than leaking
existence. The ledger (``cost_calls``, folded per run on read) is the truth
source for real money spent (不变量 #1); ``Message.usage`` is only a display
snapshot.

There is one money number per turn / window. A BYOK call prices to 0 at its
source, so an account that only ran BYOK reports tokens and no money — no
second "estimate" column and no deployment-level billing flag are needed.
"""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, Query

from agentcore.agents.repository import AgentRepository
from agentcore.api.cost_view import cost_breakdown, usage_breakdown
from agentcore.api.dependencies import (
    AuthUser,
    get_agent_repo,
    get_cost_ledger_repo,
)
from agentcore.api.schemas import (
    AgentCostLine,
    ConversationCost,
    DailyCost,
    ModelCostLine,
    TurnCost,
    UsageActivityLine,
    UsageActivityPage,
    UsageActivityWindow,
    UsageSummary,
    UsageWindow,
)
from agentcore.core.errors import NotFoundError
from agentcore.costing import RunCost
from agentcore.db.repositories import (
    CostLedgerRepository,
)

router = APIRouter(tags=["usage"])

# Account dashboard trend window: the last N UTC days (incl today) shown as a
# spend sparkline. Fixed length so the series is zero-filled and stable.
_TREND_DAYS = 30
_ACTIVITY_PAGE_MAX = 50


def _sum_rows(rows: list[RunCost]) -> tuple[dict, dict, int]:
    """Roll up a turn's payroll rows into (usage, cost, rounds).

    Summed in Python from the rows already fetched for the payroll (no second
    query). Unbilled (BYOK) rows carry zero money in the JSONB, so they add
    tokens and no money.
    """
    usage = {"input": 0, "output": 0, "reasoning": 0, "cache_hit": 0, "cache_miss": 0}
    cost = {"input": 0, "cached": 0, "output": 0, "total": 0, "pricing_source": "curated"}
    rounds = 0
    for row in rows:
        for key in usage:
            usage[key] += int((row.tokens or {}).get(key, 0))
        row_cost = row.cost or {}
        billed = int(row.cost_total_nano or 0)
        if billed:
            for key in ("input", "cached", "output"):
                cost[key] += int(row_cost.get(key, 0))
            cost["total"] += billed
            cost.setdefault("currency", str(row.currency or row_cost.get("currency") or "CNY"))
            if row_cost.get("pricing_source"):
                cost["pricing_source"] = str(row_cost["pricing_source"])
        rounds += int(row.rounds or 0)
    return usage, cost, rounds


@router.get("/messages/{message_id}/cost", response_model=TurnCost)
async def get_message_cost(
    message_id: str,
    user: AuthUser,
    repo: CostLedgerRepository = Depends(get_cost_ledger_repo),
) -> TurnCost:
    """The team payroll for one assistant turn (per-Agent cost + the turn total).

    Rebuilt from the ledger by ``message_id`` (scoped to the caller), so a past
    turn's payroll replays on reload. An unknown / non-owned message yields zeros
    + an empty roster rather than 404 — it never leaks whether the id exists.
    """
    rows = list(await repo.list_for_message(message_id, user_id=user.user_id))
    agents = []
    for row in rows:
        row_cost = row.cost or {}
        billed = int(row.cost_total_nano or 0)
        # Currency lives on the ledger's scalar column, not in the JSONB body
        # (``split_cost`` keeps the body to money keys + sources), so stamp it here.
        row_currency = str(row.currency or row_cost.get("currency") or "CNY")
        agents.append(
            AgentCostLine(
                run_id=row.run_id,
                agent_id=row.agent_id,
                role=row.persona or row.role,
                model=row.model,
                usage=usage_breakdown(row.tokens or {}),
                cost=cost_breakdown(
                    {
                        "total": billed,
                        "input": int(row_cost.get("input", 0)),
                        "cached": int(row_cost.get("cached", 0)),
                        "output": int(row_cost.get("output", 0)),
                        "currency": row_currency,
                        "pricing_source": str(row_cost.get("pricing_source") or "curated"),
                    }
                ),
                duration_ms=int(row.duration_ms or 0),
            )
        )
    usage, cost, rounds = _sum_rows(rows)
    return TurnCost(
        message_id=message_id,
        usage=usage_breakdown(usage),
        cost=cost_breakdown(cost),
        rounds=rounds,
        agents=agents,
    )


@router.get("/conversations/{conversation_id}/cost", response_model=ConversationCost)
async def get_conversation_cost(
    conversation_id: str,
    user: AuthUser,
    conv_repo: AgentRepository = Depends(get_agent_repo),
    repo: CostLedgerRepository = Depends(get_cost_ledger_repo),
) -> ConversationCost:
    """A conversation's cumulative spend (对话累计 — the conversation-header chip).

    404 for a non-owner, consistent with the other conversation reads.
    """
    conv = await conv_repo.get_by_id(conversation_id, user_id=user.user_id)
    if not conv:
        raise NotFoundError("对话不存在")
    agg = await repo.aggregate_for_agent(conversation_id, user_id=user.user_id)
    return ConversationCost(
        conversation_id=conversation_id,
        usage=usage_breakdown(agg["usage"]),
        cost=cost_breakdown(agg["cost"]),
        turns=agg["turns"],
    )


@router.get("/usage/summary", response_model=UsageSummary)
async def get_usage_summary(
    user: AuthUser,
    repo: CostLedgerRepository = Depends(get_cost_ledger_repo),
) -> UsageSummary:
    """Account dashboard: today's tokens/cost, the month's cost, the 30-day
    daily-cost trend, and this month's by-model mix.

    Windows are bounded at the current UTC day / month start (MVP — a per-user
    timezone is a later refinement). ``recent_daily_cost`` is the last
    ``_TREND_DAYS`` UTC days (zero-filled, oldest-first) for the sparkline.
    Money is nano-CNY; ``CostBreakdown.cny_total`` is already yuan (no FX).
    Per-role split lives on the turn payroll
    (``GET /messages/{id}/cost``), not this monthly account view.
    Conversation-level rows live on ``GET /usage/activity``.

    This is the account total, so it also carries spend that belongs to no
    conversation at all (AI 改写 — ``role=assist`` ledger rows).
    ``requests`` counts assistant turns only, so those rows raise 花销 without
    raising 请求数.

    No quota caps ride along: account-level spend windows were retired
    (成本配额与计费 §〇·八). Spend here is an observation, not a ceiling.
    """
    now = datetime.now(UTC)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = day_start.replace(day=1)

    today = await repo.aggregate_for_window(user_id=user.user_id, since=day_start)
    month = await repo.aggregate_for_window(user_id=user.user_id, since=month_start)
    month_by_model = await repo.aggregate_by_model_for_window(
        user_id=user.user_id, since=month_start
    )

    # 近 30 日趋势: zero-fill the daily map into a fixed, oldest-first series ending
    # today, so the sparkline is a stable length even for sparse spend.
    trend_start = day_start - timedelta(days=_TREND_DAYS - 1)
    daily = await repo.aggregate_daily_for_window(user_id=user.user_id, since=trend_start)
    recent_daily_cost = []
    for i in range(_TREND_DAYS):
        iso = (trend_start + timedelta(days=i)).date().isoformat()
        recent_daily_cost.append(DailyCost(date=iso, cost_total=daily.get(iso, 0)))

    return UsageSummary(
        today=UsageWindow(
            usage=usage_breakdown(today["usage"]),
            cost=cost_breakdown(today["cost"]),
            requests=today["turns"],
        ),
        month=UsageWindow(
            usage=usage_breakdown(month["usage"]),
            cost=cost_breakdown(month["cost"]),
            requests=month["turns"],
        ),
        recent_daily_cost=recent_daily_cost,
        month_by_model=[
            ModelCostLine(
                model=row["model"],
                calls=int(row["calls"]),
                tokens_total=int(row["tokens_total"]),
                cost_total=int(row["cost_total"]),
            )
            for row in month_by_model
        ],
    )


def _activity_since(window: UsageActivityWindow, now: datetime) -> datetime:
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if window == "today":
        return day_start
    if window == "7d":
        return day_start - timedelta(days=6)
    return day_start.replace(day=1)


@router.get("/usage/activity", response_model=UsageActivityPage)
async def get_usage_activity(
    user: AuthUser,
    window: UsageActivityWindow = Query("month"),
    model: str | None = Query(None, max_length=50),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=_ACTIVITY_PAGE_MAX),
    repo: CostLedgerRepository = Depends(get_cost_ledger_repo),
) -> UsageActivityPage:
    """Recent spend grouped by conversation (用量活动表).

    One row per conversation in the window; account-level AI 改写 is one extra
    row with a null ``conversation_id``. ``model`` keeps rows that used that
    billed model id and slices tokens/cost to it. Ordered by last spend.
    """
    now = datetime.now(UTC)
    model_id = (model or "").strip() or None
    agg = await repo.aggregate_activity_for_window(
        user_id=user.user_id,
        since=_activity_since(window, now),
        model=model_id,
        limit=page_size,
        offset=(page - 1) * page_size,
    )
    return UsageActivityPage(
        data=[
            UsageActivityLine(
                # Repo keys rows by ``agent_id`` (the storage rename); the
                # activity view keeps the product word — one row per 对话,
                # NULL = account-level AI 改写.
                conversation_id=row["agent_id"],
                kind="assist" if row["agent_id"] is None else "conversation",
                title=row["title"],
                deleted=bool(row["deleted"]),
                models=list(row["models"]),
                usage=usage_breakdown(row["usage"]),
                cost=cost_breakdown(row["cost"]),
                last_at=row["last_at"],
                turns=int(row["turns"]),
            )
            for row in agg["items"]
        ],
        total=int(agg["total"]),
        usage=usage_breakdown(agg["usage"]),
        cost=cost_breakdown(agg["cost"]),
        page=page,
        page_size=page_size,
        window=window,
        model=model_id,
    )
