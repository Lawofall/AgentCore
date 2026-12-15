"""M11 billing-chain regression (zero LLM, per-PR unit suite).

Pins the five seams the architecture audit called out. Prefer thin fakes over
re-testing surfaces already covered by ``test_billing_preference`` /
``test_cost_ledger_queue`` / ``test_turn_cost_ledger`` / ``test_billing_attribution``.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from agentcore.billing import cost_ledger_queue as queue_mod
from agentcore.billing.attribution import (
    attribution_headers_from_context,
    default_role_for_agent,
    parse_attribution_headers,
)
from agentcore.billing.cost_ledger_queue import MemoryOutboxBackend
from agentcore.billing.turn_ledger import (
    drain_cost_ledger_before_reconcile,
    reconcile_turn_cost_ledger,
)
from agentcore.core.log_context import log_context
from agentcore.llm.credentials import (
    INFERENCE_AGENT_HEADER,
    INFERENCE_PARENT_RUN_HEADER,
    INFERENCE_ROLE_HEADER,
    INFERENCE_RUN_HEADER,
)
from agentcore.runtime.costing import ROLE_CAPTAIN, ROLE_MEMBER


class _FakeSession:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        return False


class _IdempotentLedgerRepo:
    """Minimal sink mimicking UNIQUE ``call_id`` (the only ledger table)."""

    def __init__(self, _session=None):
        pass

    # Shared across drain retries within one test (repo constructed per write).
    calls_by_id: dict[str, dict] = {}

    @classmethod
    def reset(cls) -> None:
        cls.calls_by_id = {}

    async def record_calls(self, **kw) -> int:
        written = 0
        for call in kw.get("calls") or []:
            cid = str(call["call_id"])
            if cid in self.calls_by_id:
                continue
            self.calls_by_id[cid] = dict(call)
            written += 1
        return written

@pytest.fixture
def ledger_queue(monkeypatch, tmp_path):
    backend = MemoryOutboxBackend()
    queue = queue_mod.reset_cost_ledger_queue_for_tests(backend=backend)
    monkeypatch.setattr(queue_mod.settings, "data_dir", str(tmp_path))
    _IdempotentLedgerRepo.reset()
    return queue


def _user():
    return SimpleNamespace(user_id="u1", is_unlimited=False)


# --- gate / preflight ---------------------------------------------------------


# --- drain / outbox 不双计 ----------------------------------------------------


@pytest.mark.asyncio
async def test_drain_redrain_same_call_id_does_not_double_nano(monkeypatch, ledger_queue):
    """At-least-once drain + UNIQUE call_id → stored nano stays single-shot."""
    monkeypatch.setattr("agentcore.db.base.telemetry_session_factory", lambda: _FakeSession())
    monkeypatch.setattr(
        "agentcore.db.repositories.CostLedgerRepository",
        _IdempotentLedgerRepo,
    )

    call = {
        "call_id": "call-fixed",
        "run_id": "run-1",
        "role": ROLE_MEMBER,
        "model": "m",
        "tokens": {},
        "cost": {},
        "cost_total_nano": 500,
        "currency": "USD",
        "duration_ms": 1,
    }
    await ledger_queue.enqueue_calls_async(
        user_id="u1",
        conversation_id="c1",
        calls=[call],
        source="inprocess_call",
    )
    assert await ledger_queue.drain_once() == 1
    await ledger_queue.enqueue_calls_async(
        user_id="u1",
        conversation_id="c1",
        calls=[call],
        source="inprocess_call",
    )
    assert await ledger_queue.drain_once() == 1

    assert list(_IdempotentLedgerRepo.calls_by_id) == ["call-fixed"]
    assert _IdempotentLedgerRepo.calls_by_id["call-fixed"]["cost_total_nano"] == 500


# --- turn 对账（物化已删除：账本只有 call 行） -------------------------------


@pytest.mark.asyncio
async def test_reconcile_drains_outbox_before_reading_ledger(monkeypatch):
    order: list[str] = []
    open_main_sessions = 0

    class _Queue:
        async def drain_once(self) -> int:
            order.append("drain")
            assert open_main_sessions == 0, "drain must not run under a main-pool session"
            return 0

    repo = MagicMock()
    repo.list_for_message = AsyncMock(
        side_effect=lambda *_a, **_kw: (order.append("read") or [])
    )
    repo.record_run_summaries = AsyncMock(return_value=0)

    monkeypatch.setattr(
        "agentcore.billing.cost_ledger_queue.get_cost_ledger_queue",
        lambda: _Queue(),
    )
    monkeypatch.setattr(
        "agentcore.billing.turn_ledger.CostLedgerRepository",
        lambda _s: repo,
    )

    drained = await drain_cost_ledger_before_reconcile(
        conversation_id="c1",
        message_id="m1",
    )
    open_main_sessions += 1
    try:
        await reconcile_turn_cost_ledger(
            MagicMock(),
            drained=drained,
            user_id="u1",
            conversation_id="c1",
            message_id="m1",
            cost_runs=[],
        )
    finally:
        open_main_sessions -= 1
    assert order == ["drain", "read"]
    repo.list_for_message.assert_awaited_once()
    repo.record_run_summaries.assert_not_awaited()


@pytest.mark.asyncio
async def test_reconcile_does_not_drain_while_holding_session(monkeypatch):
    """Acceptance: materialize path never calls drain_once (pool inversion guard)."""
    drain_calls = 0

    class _Queue:
        async def drain_once(self) -> int:
            nonlocal drain_calls
            drain_calls += 1
            return 0

    repo = MagicMock()
    repo.list_for_message = AsyncMock(return_value=[])
    repo.record_run_summaries = AsyncMock(return_value=0)

    monkeypatch.setattr(
        "agentcore.billing.cost_ledger_queue.get_cost_ledger_queue",
        lambda: _Queue(),
    )
    monkeypatch.setattr(
        "agentcore.billing.turn_ledger.CostLedgerRepository",
        lambda _s: repo,
    )

    drained = await drain_cost_ledger_before_reconcile(conversation_id="c1", message_id="m1")
    assert drain_calls == 1
    await reconcile_turn_cost_ledger(
        MagicMock(),
        drained=drained,
        user_id="u1",
        conversation_id="c1",
        message_id="m1",
        cost_runs=[],
    )
    assert drain_calls == 1, "reconcile must not re-enter telemetry drain under main session"


def test_cost_ledger_drained_not_constructible_directly():
    from agentcore.billing.turn_ledger import CostLedgerDrained

    with pytest.raises(TypeError, match="drain_cost_ledger_before_reconcile"):
        CostLedgerDrained()


@pytest.mark.asyncio
async def test_reconcile_returns_folded_rows_for_an_empty_fold(monkeypatch):
    """Interrupt / empty in-memory fold: the turn's spend still comes back.

    The rows are read straight off ``cost_calls``, so a caller that lost every
    ``cost_runs`` entry still gets the captain + worker lines for ``cost.recorded``.
    """
    from agentcore.costing import RunCost

    session = MagicMock()
    repo = MagicMock()
    repo.record_run_summaries = AsyncMock(return_value=0)
    worker = RunCost(
        run_id="w1",
        parent_run_id="cap_1",
        agent_id="w1",
        role=ROLE_MEMBER,
        model="m",
        tokens={"input": 1, "output": 1},
        cost={"input": 5, "cached": 0, "output": 5, "total": 10},
        cost_total_nano=10,
        currency="USD",
        rounds=1,
        duration_ms=1,
        persona="调研员",
    )
    repo.list_for_message = AsyncMock(return_value=[worker])

    monkeypatch.setattr(
        "agentcore.billing.cost_ledger_queue.get_cost_ledger_queue",
        lambda: MagicMock(drain_once=AsyncMock(return_value=0)),
    )
    monkeypatch.setattr(
        "agentcore.billing.turn_ledger.CostLedgerRepository",
        lambda _s: repo,
    )
    drained = await drain_cost_ledger_before_reconcile(conversation_id="c1", message_id="m1")
    rows = await reconcile_turn_cost_ledger(
        session,
        drained=drained,
        user_id="u1",
        conversation_id="c1",
        message_id="m1",
        cost_runs=[],
    )
    repo.record_run_summaries.assert_not_awaited()
    assert [r["run_id"] for r in rows] == ["w1"]
    assert rows[0]["role"] == ROLE_MEMBER
    assert rows[0]["persona"] == "调研员"


# --- attribution 注入 ---------------------------------------------------------


def test_attribution_headers_roundtrip_run_parent_agent_role():
    with log_context(
        run_id="del_1",
        parent_run_id="cap_1",
        agent_id="del_1",
        cost_role="member",
        persona="前端工程师",
    ):
        headers = attribution_headers_from_context()

    assert headers[INFERENCE_RUN_HEADER] == "del_1"
    assert headers[INFERENCE_PARENT_RUN_HEADER] == "cap_1"
    assert headers[INFERENCE_AGENT_HEADER] == "del_1"
    assert headers[INFERENCE_ROLE_HEADER] == "member"

    parsed = parse_attribution_headers(headers)
    assert parsed["run_id"] == "del_1"
    assert parsed["parent_run_id"] == "cap_1"
    assert parsed["agent_id"] == "del_1"
    assert parsed["role"] == "member"
    assert parsed["persona"] == "前端工程师"
    assert parsed["call_id"]


def test_parse_attribution_rejects_unknown_role():
    headers = {INFERENCE_ROLE_HEADER: "hacker"}
    assert parse_attribution_headers(headers)["role"] is None


def test_default_role_for_agent_shapes():
    assert default_role_for_agent(agent_id="CEO", run_id=None) == ROLE_CAPTAIN
    assert default_role_for_agent(agent_id="captain", run_id=None) == ROLE_CAPTAIN
    assert default_role_for_agent(agent_id="del_1", run_id="del_1") == ROLE_MEMBER
    assert default_role_for_agent(agent_id="del_1", run_id=None) == ROLE_MEMBER
    assert default_role_for_agent(agent_id=None, run_id=None) == ROLE_CAPTAIN


def test_resolve_ledger_role_prefer_explicit():
    from agentcore.billing.attribution import resolve_ledger_role

    assert resolve_ledger_role(role="arena", agent_id="CEO") == "arena"
    assert resolve_ledger_role(role="memory") == "memory"
    assert resolve_ledger_role(role=None, agent_id="del_1") == ROLE_MEMBER
