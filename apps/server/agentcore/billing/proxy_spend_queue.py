"""Inference ``proxy_spend`` enqueue — thin facade over :mod:`cost_ledger_queue`.

Prices one proxied LLM call into a ``CallCost`` detail row (with optional run /
persona attribution from sidecar headers), then enqueues onto the shared ledger
outbox (Postgres ``cost_ledger_outbox``). Drain inserts ``cost_calls`` — the
only ledger table; the per-run view is folded on read (as-built: 成本配额 §三).
Drain / lifespan live on ``CostLedgerQueue``.

Pricing / attribution field assembly is shared with in-process metering via
:mod:`agentcore.billing.ledger_call` — this facade only stamps
``source=proxy_spend``.
"""

from __future__ import annotations

from dataclasses import asdict

from agentcore.billing.cost_ledger_queue import (
    CostLedgerQueue,
    get_cost_ledger_queue,
    reset_cost_ledger_queue_for_tests,
)
from agentcore.billing.ledger_call import assemble_ledger_call
from agentcore.core.logging import get_logger
from agentcore.llm.provider.protocol import TokenUsage

logger = get_logger(__name__)

# Re-export so existing imports (`get_proxy_spend_queue`, test reset) keep working.
__all__ = [
    "ProxySpendQueue",
    "get_proxy_spend_queue",
    "reset_proxy_spend_queue_for_tests",
]


class ProxySpendQueue:
    """Compatibility wrapper: proxy spend → shared :class:`CostLedgerQueue`."""

    def __init__(self, ledger: CostLedgerQueue | None = None) -> None:
        self._ledger = ledger or get_cost_ledger_queue()

    @property
    def running(self) -> bool:
        return self._ledger.running

    def enqueue(
        self,
        *,
        user_id: str,
        conversation_id: str | None,
        model: str,
        usage: TokenUsage,
        trace_id: str | None = None,
        message_id: str | None = None,
        run_id: str | None = None,
        parent_run_id: str | None = None,
        agent_id: str | None = None,
        role: str | None = None,
        persona: str | None = None,
        call_id: str | None = None,
        credential_source: str | None = None,
        duration_ms: int = 0,
    ) -> str | None:
        """Price one inference call and enqueue a detail row.

        A missing ``conversation_id`` header no longer drops the spend — the row
        goes in account-level (NULL conversation), same shape as in-process
        metering. The header gap stays observable, since a sidecar turn should
        always carry one.
        """
        conversation_id = conversation_id or None
        if conversation_id is None:
            logger.warning(
                "inference.proxy_spend_no_conversation",
                user_id=user_id,
                model=model,
            )

        call = assemble_ledger_call(
            model=model,
            usage=usage,
            role=role,
            run_id=run_id,
            parent_run_id=parent_run_id,
            agent_id=agent_id,
            persona=persona,
            call_id=call_id,
            duration_ms=duration_ms,
            credential_source=credential_source,
        )
        record_id = self._ledger.enqueue_calls(
            user_id=user_id,
            conversation_id=conversation_id,
            message_id=message_id,
            trace_id=trace_id,
            calls=[asdict(call)],
            source="proxy_spend",
        )
        if record_id is None:
            logger.error(
                "inference.proxy_spend_enqueue_failed",
                user_id=user_id,
                conversation_id=conversation_id,
            )
        else:
            # Per-call happy path: debug so jsonl rotation keeps llm.call. Ledger
            # truth is Postgres, not this enqueue ack.
            logger.debug(
                "inference.proxy_spend_enqueued",
                record_id=record_id,
                call_id=call.call_id,
                run_id=call.run_id,
                role=call.role,
                persona=call.persona,
                conversation_id=conversation_id,
            )
        return record_id

    def start(self) -> None:
        self._ledger.start()

    async def stop(self) -> None:
        await self._ledger.stop()

    async def drain_once(self) -> int:
        return await self._ledger.drain_once()


def get_proxy_spend_queue() -> ProxySpendQueue:
    """Process-wide proxy facade over the shared ledger queue."""
    return ProxySpendQueue(get_cost_ledger_queue())


def reset_proxy_spend_queue_for_tests() -> ProxySpendQueue:
    """Replace the shared ledger singleton and return a proxy facade (tests only)."""
    return ProxySpendQueue(reset_cost_ledger_queue_for_tests())
