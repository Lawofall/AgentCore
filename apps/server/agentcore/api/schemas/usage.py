"""Cost & usage (团队工资单 + 账户仪表盘) schemas.

Money is integer nano (1 unit = 1e9) everywhere — never a float — denominated in
each breakdown's own ``currency``. There is one price book (curated selling CNY)
and **one money column**: a BYOK call prices to 0, so a payload never carries a
second "estimate" copy of the same spend. **Nothing is converted** (无 FX), so a
client picks its symbol from ``currency``, never from the field name.
Token fields use the ledger short keys (matching cost_calls.tokens /
RunState.usage), distinct from message_end's legacy ``*_tokens`` SSE shape.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class CostBreakdown(BaseModel):
    """A run's / turn's / window's cost in integer nano-money (canonical).

    One breakdown per payload: there is no separate BYOK estimate, because the
    platform holds no price for a call the user paid their own vendor for.
    """

    input: int
    cached: int
    output: int
    total: int
    currency: str = "CNY"
    # Major units = total / 1e9, in ``currency`` (元 for CNY, dollars for USD).
    # Legacy field name kept so clients don't break; it is not a CNY promise.
    cny_total: float
    # Which price layer produced these numbers (缺省 curated 兼容旧数据).
    pricing_source: str = "curated"


class UsageError(BaseModel):
    """Structured turn error persisted on the messages.usage JSON column.

    Pure-failure rows keep ``message.content`` empty and put the cause here (and on
    journal ``turn_end.error``). REST must project this so reload can paint a face
    even when the journal is sparse.
    """

    code: str
    message: str


class UsageBreakdown(BaseModel):
    """Token counts (cache_hit + cache_miss == input; reasoning ⊆ output).

    ``error`` is optional: present on failed / empty turns that stored a structured
    cause on the usage column. Token fields may be zeros when only ``error`` is set.
    ``last_prompt`` is the latest single-request prompt on this message/run
    (window fill). Omitted on window aggregates and old rows — not summed ``input``.
    """

    input: int
    output: int
    reasoning: int
    cache_hit: int
    cache_miss: int
    last_prompt: int | None = None
    error: UsageError | None = None


class AgentCostLine(BaseModel):
    """One participant's row in the team payroll (one Run = one Agent)."""

    run_id: str
    agent_id: str | None
    role: str
    model: str
    usage: UsageBreakdown
    cost: CostBreakdown
    duration_ms: int


class TurnCost(BaseModel):
    """A turn's cost + per-Agent payroll (``GET /messages/{id}/cost``).

    Rebuilt from the ``cost_calls`` ledger by message_id, so it replays a past
    turn's payroll on reload. ``agents`` is empty when the turn has no ledger
    rows (e.g. unknown / non-owned message — never leaks existence).
    """

    message_id: str
    usage: UsageBreakdown
    cost: CostBreakdown
    rounds: int
    agents: list[AgentCostLine]


class ConversationCost(BaseModel):
    """A conversation's cumulative spend (``GET /conversations/{id}/cost``)."""

    conversation_id: str
    usage: UsageBreakdown
    cost: CostBreakdown
    turns: int


class UsageWindow(BaseModel):
    """Aggregated usage over a time window (today / month)."""

    usage: UsageBreakdown
    cost: CostBreakdown
    # Distinct assistant turns in the window. A usage statistic, not a quota.
    requests: int


class ModelCostLine(BaseModel):
    """One model's call-level spend over a window (account 用量 / admin 看板).

    Aggregated from ``cost_calls`` (``GROUP BY model``), i.e. straight off the
    call rows — never from a per-run rollup, whose ``model`` only records the
    run's first call and would mis-attribute a multi-model run. Money is integer
    nano-CNY; ``tokens_total`` is
    ``SUM(input + output + reasoning)``. Clients format ¥ as ``cost_total / 1e9``.
    """

    model: str
    # LLM call rows in the window (``cost_calls`` row count).
    calls: int
    tokens_total: int
    cost_total: int


class DailyCost(BaseModel):
    """One UTC day's total spend — a point in the dashboard trend sparkline."""

    # ISO date (YYYY-MM-DD) of the UTC calendar day.
    date: str
    cost_total: int


UsageActivityWindow = Literal["today", "7d", "month"]
UsageActivityKind = Literal["conversation", "assist"]


class UsageActivityLine(BaseModel):
    """One conversation (or account-level AI 改写) in the usage activity list."""

    conversation_id: str | None = None
    kind: UsageActivityKind
    title: str
    deleted: bool = False
    models: list[str] = Field(default_factory=list)
    usage: UsageBreakdown
    cost: CostBreakdown
    last_at: datetime
    turns: int


class UsageActivityPage(BaseModel):
    """Paginated conversation spend (``GET /usage/activity``).

    ``usage`` / ``cost`` are the filtered window totals (every matching
    conversation, not the current page). ``total`` is the conversation-row count
    for that same filter.
    """

    data: list[UsageActivityLine]
    total: int
    usage: UsageBreakdown
    cost: CostBreakdown
    page: int
    page_size: int
    window: UsageActivityWindow
    model: str | None = None


class UsageSummary(BaseModel):
    """Account dashboard payload (``GET /usage/summary``).

    Money fields are nano-CNY; ``CostBreakdown.cny_total`` is already yuan.
    API no longer ships an FX rate. Activity rows are a separate list endpoint.

    There is no deployment-wide billing flag on the wire: a deployment whose
    calls are all BYOK simply reports zero money with non-zero tokens, which is
    enough for a client to explain the numbers without a second source of truth.
    """

    today: UsageWindow
    month: UsageWindow
    # Last 30 UTC days incl today, oldest-first, zero-filled — the trend sparkline.
    recent_daily_cost: list[DailyCost]
    # This month's call-level mix (cost_calls). Empty when nothing was billed.
    month_by_model: list[ModelCostLine] = Field(default_factory=list)
