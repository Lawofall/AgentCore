"""proxy_spend durable queue: drain, idempotent call_id dedupe, telemetry pool isolation."""

from __future__ import annotations

import pytest

from agentcore.billing import cost_ledger_queue as ledger_mod
from agentcore.billing import proxy_spend_queue as queue_mod
from agentcore.billing.cost_ledger_queue import MemoryOutboxBackend
from agentcore.llm.provider.protocol import TokenUsage


class _FakeSession:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_exc):
        return False


def _usage() -> TokenUsage:
    return TokenUsage(input_tokens=10, output_tokens=2)


@pytest.fixture
def spend_queue(monkeypatch, tmp_path):
    backend = MemoryOutboxBackend()
    ledger_mod.reset_cost_ledger_queue_for_tests(backend=backend)
    monkeypatch.setattr(ledger_mod.settings, "data_dir", str(tmp_path))
    return queue_mod.get_proxy_spend_queue()


async def test_enqueue_then_drain_records(monkeypatch, spend_queue):
    calls: list = []

    class Repo:
        def __init__(self, _session):
            pass

        async def record_calls(self, **kw):
            calls.append(kw)
            return 1

    monkeypatch.setattr("agentcore.db.base.telemetry_session_factory", lambda: _FakeSession())
    monkeypatch.setattr("agentcore.db.repositories.CostLedgerRepository", Repo)

    rid = spend_queue.enqueue(
        user_id="u1",
        conversation_id="c1",
        model="deepseek-v4-flash",
        usage=_usage(),
        message_id="m1",
        trace_id="t1",
        run_id="run-1",
        role="member",
        persona="调研员",
    )
    assert rid is not None
    assert await spend_queue.drain_once() == 1
    assert calls and calls[0]["message_id"] == "m1"
    assert calls[0]["calls"][0]["call_id"]
    assert calls[0]["calls"][0]["persona"] == "调研员"
    assert calls[0]["calls"][0]["run_id"] == "run-1"


async def test_drain_retry_same_call_id_no_double_bill(monkeypatch, spend_queue):
    """At-least-once: re-draining the same logical call reuses call_id (ledger dedupes)."""
    seen_call_ids: list[str] = []

    class Repo:
        def __init__(self, _session):
            pass

        async def record_calls(self, **kw):
            seen_call_ids.append(kw["calls"][0]["call_id"])
            return 1

    monkeypatch.setattr("agentcore.db.base.telemetry_session_factory", lambda: _FakeSession())
    monkeypatch.setattr("agentcore.db.repositories.CostLedgerRepository", Repo)

    spend_queue.enqueue(
        user_id="u1",
        conversation_id="c1",
        model="m",
        usage=_usage(),
        call_id="call-fixed",
    )
    assert await spend_queue.drain_once() == 1
    assert seen_call_ids == ["call-fixed"]

    spend_queue.enqueue(
        user_id="u1",
        conversation_id="c1",
        model="m",
        usage=_usage(),
        call_id="call-fixed",
    )
    assert await spend_queue.drain_once() == 1
    assert seen_call_ids == ["call-fixed", "call-fixed"]


async def test_survives_via_shared_outbox(monkeypatch, tmp_path):
    """Pending outbox rows survive a queue singleton reset (new process analogue)."""
    calls: list = []
    shared = MemoryOutboxBackend()

    class Repo:
        def __init__(self, _session):
            pass

        async def record_calls(self, **kw):
            calls.append(kw)
            return 1

    monkeypatch.setattr("agentcore.db.base.telemetry_session_factory", lambda: _FakeSession())
    monkeypatch.setattr("agentcore.db.repositories.CostLedgerRepository", Repo)
    monkeypatch.setattr(ledger_mod.settings, "data_dir", str(tmp_path))

    first = queue_mod.ProxySpendQueue(
        ledger_mod.reset_cost_ledger_queue_for_tests(backend=shared)
    )
    first.enqueue(
        user_id="u1",
        conversation_id="c1",
        model="m",
        usage=_usage(),
    )
    await first._ledger._await_pending_enqueues()

    restarted = queue_mod.ProxySpendQueue(ledger_mod.CostLedgerQueue(backend=shared))
    assert await restarted.drain_once() == 1
    assert len(calls) == 1


async def test_journal_uses_telemetry_pool_not_primary(monkeypatch):
    """Journal drain must check out the telemetry factory (pool isolation)."""
    from agentcore.runtime.journal.writer import TurnJournalWriter

    used: list[str] = []

    class Tracker:
        def factory(self):
            used.append("telemetry")
            return _FakeSession()

    class Repo:
        def __init__(self, _session):
            pass

        async def append(self, **_kw):
            return None

    def primary_boom():
        used.append("primary")
        raise AssertionError("journal must not use the primary pool")

    monkeypatch.setattr(
        "agentcore.conversation.store.cloud.telemetry_session_factory", Tracker().factory
    )
    monkeypatch.setattr("agentcore.conversation.store.cloud.async_session_factory", primary_boom)
    monkeypatch.setattr("agentcore.conversation.store.cloud.TurnJournalRepository", Repo)
    monkeypatch.setattr(
        "agentcore.runtime.audit.hooks.on_journal_fact_appended", lambda entry: None
    )

    writer = TurnJournalWriter(turn_id="m1", conversation_id="c1", trace_id="t1")
    fut = writer.schedule_append({"kind": "k"})
    await writer.flush()
    assert fut is not None and fut.done()
    assert used == ["telemetry"]


class _LevelSpy:
    def __init__(self) -> None:
        self.events: list[tuple[str, str, dict]] = []

    def _record(self, level: str, event: str, **kwargs) -> None:
        self.events.append((level, event, kwargs))

    def debug(self, event: str, **kwargs) -> None:
        self._record("debug", event, **kwargs)

    def info(self, event: str, **kwargs) -> None:
        self._record("info", event, **kwargs)

    def warning(self, event: str, **kwargs) -> None:
        self._record("warning", event, **kwargs)

    def error(self, event: str, **kwargs) -> None:
        self._record("error", event, **kwargs)


async def test_proxy_spend_enqueued_is_debug(monkeypatch, spend_queue):
    """Per-call proxy enqueue ack is debug so jsonl keeps llm.call (ledger is Postgres)."""
    spy = _LevelSpy()
    monkeypatch.setattr(queue_mod, "logger", spy)

    rid = spend_queue.enqueue(
        user_id="u1",
        conversation_id="c1",
        model="deepseek-v4-flash",
        usage=_usage(),
        message_id="m1",
        run_id="run-1",
        role="member",
        persona="调研员",
    )
    assert rid is not None
    names = [(level, event) for level, event, _ in spy.events]
    assert ("debug", "inference.proxy_spend_enqueued") in names
    assert ("info", "inference.proxy_spend_enqueued") not in names
