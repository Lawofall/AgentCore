"""Unit tests for the per-run cost ledger builders (runtime/costing.py).

Pure and DB-free: they pin how a finished run becomes a ``cost_events`` row.
Both a delegated member and the captain root read the price the executor already
stamped onto their ``RunState`` (neither is re-priced — pricing happens once, in
the executor, via :func:`calculate_cost`); these builders only reshape that priced
state into a ledger row. Money is integer nano-CNY throughout.
"""

from dataclasses import asdict
from datetime import UTC, datetime

from agentcore.llm.pricing import calculate_cost
from agentcore.llm.profiles import DEEPSEEK_V4_FLASH, DEEPSEEK_V4_PRO
from agentcore.llm.provider.protocol import TokenUsage
from agentcore.runtime.costing import (
    ROLE_CAPTAIN,
    ROLE_MEMBER,
    WorkerResultAccumulator,
    aggregate_cost,
    aggregate_usage_tokens,
    captain_run_cost_from_state,
    member_run_cost,
    priced_call_cost,
)


def test_resolve_run_models_arena_falls_back_to_main_not_worker():
    from agentcore.llm.profiles import TurnProfiles
    from agentcore.runtime.costing import ROLE_ARENA, ROLE_MEMBER, resolve_run_models

    profiles = TurnProfiles(
        model="main-pro",
        model_overrides={"agent": "worker-flash"},
    )
    priced, request = resolve_run_models(profiles, "", cost_role=ROLE_ARENA)
    assert priced == "main-pro"
    assert request == "main-pro"
    priced_m, request_m = resolve_run_models(profiles, "", cost_role=ROLE_MEMBER)
    assert priced_m == "worker-flash"
    assert request_m == "worker-flash"
    # Explicit spec.model still wins (Phase 3 / injected main).
    priced_x, _ = resolve_run_models(profiles, "injected-main", cost_role=ROLE_ARENA)
    assert priced_x == "injected-main"
    # Route-key injection: price bare id, request keeps prefix.
    priced_r, request_r = resolve_run_models(profiles, "platform/gpt-4o", cost_role=ROLE_ARENA)
    assert priced_r == "gpt-4o"
    assert request_r == "platform/gpt-4o"
    priced_b, request_b = resolve_run_models(profiles, "prov-1/deepseek-chat", cost_role=ROLE_ARENA)
    assert priced_b == "deepseek-chat"
    assert request_b == "prov-1/deepseek-chat"


def test_aggregate_cost_empty_is_zero():
    # A turn with no priced runs (nothing metered) aggregates to a clean zero
    # block rather than an empty dict, so message_end.cost is always well-formed.
    assert aggregate_cost([]) == {
        "input": 0,
        "cached": 0,
        "output": 0,
        "total": 0,
        "estimated_total": 0,
        "currency": "CNY",
        "estimated_currency": "CNY",
        "pricing_source": "curated",
    }


def test_aggregate_cost_byok_nominal_lands_on_display_total():
    usage = TokenUsage(cache_miss_tokens=1_000, output_tokens=100)
    priced = calculate_cost(DEEPSEEK_V4_FLASH, usage, credential_source="user")
    call = priced_call_cost(
        model=DEEPSEEK_V4_FLASH, usage=usage, role=ROLE_CAPTAIN, credential_source="user"
    )
    row = asdict(call)
    agg = aggregate_cost([row])
    assert call.cost_total_nano == 0
    assert agg["total"] == priced.total
    assert agg["estimated_total"] == priced.total
    assert agg["currency"] == "CNY"
    assert agg["pricing_source"] == "curated"


def test_aggregate_usage_tokens_sums_ledger_rows():
    """Bubble ``messages.usage`` long-keys must match summed ``cost_events.tokens``."""
    rows = [
        {"tokens": {"input": 10, "output": 2, "cache_hit": 3, "cache_miss": 7}},
        {"tokens": {"input": 50, "output": 8, "reasoning": 1, "cache_hit": 4}},
        {"tokens": None},
    ]
    assert aggregate_usage_tokens(rows) == {
        "input_tokens": 60,
        "output_tokens": 10,
        "reasoning_tokens": 1,
        "cache_hit_tokens": 7,
        "cache_miss_tokens": 7,
    }
    assert aggregate_usage_tokens([]) == {
        "input_tokens": 0,
        "output_tokens": 0,
        "reasoning_tokens": 0,
        "cache_hit_tokens": 0,
        "cache_miss_tokens": 0,
    }


def test_collab_tally_starts_at_zero():
    # 协作质量 (学·度量 §2.5): a fresh accumulator carries a zeroed tally, so a plain
    # single-agent / no-boundary turn persists zeros (byte-for-byte unchanged behavior).
    acc = WorkerResultAccumulator()
    assert acc.collab == {
        "boundary_yields": 0,
        "boundary_yields_by_user": 0,
        "scope_signals": 0,
        "escalations": 0,
    }
    assert acc.continuations == []
    assert acc.user_continuations == []


def test_collab_tally_rolls_up_nested_subteams_via_merge():
    # A nested lead's sub-team signals must roll up to the captain the SAME parent/child
    # path as usage — merge() folds the child accumulator's collab counters in, so a
    # depth-2 boundary/drift is not lost from the turn-level 方向盘.
    captain = WorkerResultAccumulator()
    captain.collab["boundary_yields"] += 1
    captain.collab["scope_signals"] += 2

    lead = WorkerResultAccumulator()
    lead.collab["boundary_yields"] += 1
    # 子团队里那次让出是用户在计划复核上拍板的：总数照记，同时记进「用户促成」子集，
    # 这样卷到 captain 后用户面仍减得掉，不会把用户自己的拍板说成队友互检。
    lead.collab["boundary_yields_by_user"] += 1
    lead.collab["scope_signals"] += 3
    lead.collab["escalations"] += 4

    captain.merge(lead)

    assert captain.collab == {
        "boundary_yields": 2,
        "boundary_yields_by_user": 1,
        "scope_signals": 5,
        "escalations": 4,
    }
