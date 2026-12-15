"""Admin console landing dashboard (控制台概览)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends

from agentcore.api.cost_view import cost_breakdown
from agentcore.api.dependencies import (
    AdminUser,
    get_cost_ledger_repo,
    get_user_repo,
)
from agentcore.api.routes.admin._shared import _TREND_DAYS, _health_window
from agentcore.api.schemas import (
    AdminOverview,
    DailyCost,
    DailyTurns,
)
from agentcore.db.base import database_ready
from agentcore.db.repositories import (
    CostLedgerRepository,
    UserRepository,
)
from agentcore.realtime.hub import default_event_hub

router = APIRouter(tags=["admin"])

# 概览首页「近期错误」feed length — a short glance on the dashboard (the full feed
# lives on the 观测 page).
_OVERVIEW_ERRORS = 5


@router.get("/overview", response_model=AdminOverview)
async def overview(
    admin: AdminUser,
    users: UserRepository = Depends(get_user_repo),
    cost_repo: CostLedgerRepository = Depends(get_cost_ledger_repo),
) -> AdminOverview:
    now = datetime.now(UTC)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = day_start - timedelta(days=_TREND_DAYS - 1)

    today_health = {
        "turns": 0,
        "errors": 0,
        "avg_duration_ms": 0,
        "p95_duration_ms": 0,
        "avg_rounds": 0.0,
        "delegated": 0,
        "input_tokens": 0,
        "output_tokens": 0,
        "first_plan_survived": 0,
        "boundary_yields": 0,
        "scope_signals": 0,
        "revises": 0,
        "escalations": 0,
    }
    active_users_today = 0
    today_cost = await cost_repo.aggregate_for_window(since=day_start)

    daily_cost = await cost_repo.aggregate_daily_for_window(since=week_start)
    recent_daily_cost = []
    for i in range(_TREND_DAYS):
        iso = (week_start + timedelta(days=i)).date().isoformat()
        recent_daily_cost.append(DailyCost(date=iso, cost_total=daily_cost.get(iso, 0)))

    recent_daily_turns = [
        DailyTurns(date=(week_start + timedelta(days=i)).date().isoformat(), turns=0, errors=0)
        for i in range(_TREND_DAYS)
    ]

    counts = await users.count_overview()
    db_ok = await database_ready()

    return AdminOverview(
        active_users_today=active_users_today,
        today=_health_window(today_health),
        cost_today=cost_breakdown(today_cost["cost"]),
        users_total=counts["total"],
        users_active=counts["active"],
        admins=counts["admins"],
        users_online=default_event_hub().online_user_count(),
        recent_daily_cost=recent_daily_cost,
        recent_daily_turns=recent_daily_turns,
        database_ok=db_ok,
        recent_errors=[],
    )
