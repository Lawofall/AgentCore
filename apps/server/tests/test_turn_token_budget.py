"""Turn-level token ceiling: settings + meter + reject / wave short-circuit."""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from agentcore.config.engine import EngineSettings
from agentcore.llm.observability import log_llm_call
from agentcore.llm.provider.protocol import TokenUsage
from agentcore.runtime.turn.token_budget import (
    REASON_TURN_TOKEN_BUDGET,
    bind_turn_token_meter,
    current_turn_tokens,
    is_turn_token_ceiling_hit,
    record_turn_tokens,
    reset_turn_token_meter,
    resolve_turn_token_ceiling,
    tokens_from_journal_entries,
    turn_token_ceiling_reject_message,
)


def test_engine_turn_token_ceiling_default():
    s = EngineSettings()
    assert s.engine_turn_token_ceiling == 30_000_000
    assert s.engine_worker_token_ceiling == 8_000_000  # orthogonal
    assert not hasattr(s, "engine_nested_turn_token_ceiling")
    assert not hasattr(s, "engine_turn_token_delivery_reserve")


def test_engine_turn_token_ceiling_disable():
    s = EngineSettings(engine_turn_token_ceiling=0)
    assert s.engine_turn_token_ceiling == 0


def test_meter_records_and_hits(monkeypatch):
    monkeypatch.setattr(
        "agentcore.runtime.turn.token_budget.resolve_turn_token_ceiling",
        lambda: 100,
    )
    token = bind_turn_token_meter(seed=0)
    try:
        assert current_turn_tokens() == 0
        assert not is_turn_token_ceiling_hit()
        record_turn_tokens(60)
        assert current_turn_tokens() == 60
        assert not is_turn_token_ceiling_hit()
        record_turn_tokens(50)
        assert current_turn_tokens() == 110
        assert is_turn_token_ceiling_hit()
        assert "110" in turn_token_ceiling_reject_message()
        assert "100" in turn_token_ceiling_reject_message()
    finally:
        reset_turn_token_meter(token)


def test_meter_off_when_ceiling_zero(monkeypatch):
    monkeypatch.setattr(
        "agentcore.runtime.turn.token_budget.resolve_turn_token_ceiling",
        lambda: 0,
    )
    token = bind_turn_token_meter(seed=999_999)
    try:
        assert not is_turn_token_ceiling_hit()
    finally:
        reset_turn_token_meter(token)


def test_record_noop_without_bound_meter():
    before = current_turn_tokens()
    record_turn_tokens(50_000)
    assert current_turn_tokens() == before


def test_log_llm_call_feeds_turn_meter(monkeypatch):
    monkeypatch.setattr(
        "agentcore.llm.observability.settings.log_llm_bodies",
        False,
    )
    monkeypatch.setattr(
        "agentcore.llm.pricing.calculate_cost",
        lambda *a, **k: MagicMock(
            total=0, credential_source="platform", pricing_source="curated"
        ),
    )
    monkeypatch.setattr(
        "agentcore.llm.pricing.resolve_credential_source",
        lambda **k: "platform",
    )
    token = bind_turn_token_meter(seed=0)
    try:
        log_llm_call(
            scenario="agent",
            model="test-model",
            usage=TokenUsage(input_tokens=40, output_tokens=10),
            finish_reason="stop",
            latency_ms=1,
            stream=False,
        )
        assert current_turn_tokens() == 50
    finally:
        reset_turn_token_meter(token)


def test_log_llm_call_feeds_turn_meter_excludes_cache_hits(monkeypatch):
    monkeypatch.setattr(
        "agentcore.llm.observability.settings.log_llm_bodies",
        False,
    )
    monkeypatch.setattr(
        "agentcore.llm.pricing.calculate_cost",
        lambda *a, **k: MagicMock(
            total=0, credential_source="platform", pricing_source="curated"
        ),
    )
    monkeypatch.setattr(
        "agentcore.llm.pricing.resolve_credential_source",
        lambda **k: "platform",
    )
    token = bind_turn_token_meter(seed=0)
    try:
        log_llm_call(
            scenario="agent",
            model="test-model",
            usage=TokenUsage(
                input_tokens=40,
                output_tokens=10,
                cache_hit_tokens=30,
                cache_miss_tokens=10,
            ),
            finish_reason="stop",
            latency_ms=1,
            stream=False,
        )
        assert current_turn_tokens() == 20  # miss + output, not billing 50
    finally:
        reset_turn_token_meter(token)


def test_tokens_from_journal_entries():
    entries = [
        {"kind": "turn_started", "payload": {}},
        {
            "kind": "llm_call",
            "payload": {"usage": {"input": 100, "output": 20}},
        },
        {
            "kind": "llm_call",
            "payload": {"usage": {"input_tokens": 30, "output_tokens": 5}},
        },
    ]
    assert tokens_from_journal_entries(entries) == 155
    assert tokens_from_journal_entries(None) == 0


def test_tokens_from_journal_entries_uses_fuse_when_cache_split_present():
    entries = [
        {
            "kind": "llm_call",
            "payload": {
                "usage": {
                    "input": 100,
                    "output": 20,
                    "cache_hit": 80,
                    "cache_miss": 20,
                }
            },
        },
    ]
    assert tokens_from_journal_entries(entries) == 40  # miss 20 + output 20


def test_maybe_inject_turn_token_budget_gate_never_injects(monkeypatch):
    from agentcore.llm.provider.protocol import LLMMessage
    from agentcore.runtime.engine.governance import (
        create_loop_controller,
        maybe_inject_turn_token_budget_gate,
        should_turn_token_budget_gate,
    )

    monkeypatch.setattr(
        "agentcore.runtime.turn.token_budget.resolve_turn_token_ceiling",
        lambda: 50,
    )
    token = bind_turn_token_meter(seed=50)
    try:
        controller = create_loop_controller(frozenset())
        assert should_turn_token_budget_gate(controller, role="captain") is True
        assert should_turn_token_budget_gate(controller, role="worker") is False

        messages: list[LLMMessage] = []
        assert (
            maybe_inject_turn_token_budget_gate(
                controller,
                messages=messages,
                run_id="r1",
                round_idx=2,
                role="captain",
            )
            is False
        )
        assert messages == []
        assert controller.turn_token_budget_gate_fired is False

        assert (
            maybe_inject_turn_token_budget_gate(
                controller,
                messages=messages,
                run_id="r1",
                round_idx=3,
                role="captain",
            )
            is False
        )
        assert messages == []
    finally:
        reset_turn_token_meter(token)


def test_audit_and_debate_gates_suppressed_when_ceiling_hit():
    """触顶禁新派；成篇/辩论承诺闸已撤，不再催派。"""
    from agentcore.runtime.engine import governance as gov

    assert not hasattr(gov, "should_audit_gate")
    assert not hasattr(gov, "should_debate_gate")


def test_should_audit_gate_skips_without_hard_when_ceiling_off():
    from agentcore.runtime.engine import governance as gov

    assert not hasattr(gov, "should_audit_gate")


def test_turn_token_budget_gate_seed_round_trip():
    from agentcore.runtime.engine.governance import create_loop_controller
    from agentcore.runtime.loop_controller import LoopController

    c = LoopController()
    c.mark_turn_token_budget_gate_fired()
    seed = c.export_seed()
    assert seed["turn_token_budget_gate_fired"] is True
    restored = create_loop_controller(frozenset(), seed=seed)
    assert restored.turn_token_budget_gate_fired is True


