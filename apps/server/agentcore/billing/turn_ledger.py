"""Turn-end cost ledger reconcile (cloud finalize / handoff / interrupt / pause).

``cost_calls`` is the billing authority **and** the only ledger table — the
per-run view (payroll / quota) is folded from those rows on read, so there is no
materialization step and no rollup that can lag behind the details.

In-process metering already writes call details. This module drains the outbox,
then folds any ``cost_runs`` orphans (e.g. ``role=vision`` 读图 rows that are
priced only onto the turn sink — not via ``log_llm_call`` metering) into a single
summary line each, so their spend is not lost.

Interrupt closers (``/stop`` / sweeper / process_kill) call the same reconcile with
empty ``cost_runs`` so already-metered calls still emit ``cost.recorded``.

Idempotent: ``call_id`` unique + ``DO NOTHING``, and an orphan is by definition a
run with no call rows, so a retry never double-bills. Captain + worker + debate
spend stay separate rows with ``role`` / ``persona`` / ``run_id`` so payroll and
``log_stats`` can split by role without changing credential-source pricing
semantics.

Pool discipline: ``drain_cost_ledger_before_reconcile`` must run **before** opening
any main-pool session. ``reconcile_turn_cost_ledger`` only reads/writes on the
caller's session and requires a ``CostLedgerDrained`` proof so drain cannot be
forgotten (and cannot run while a main-pool connection is held).
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.core.logging import get_logger
from agentcore.db.repositories.billing import CostLedgerRepository

logger = get_logger(__name__)

_DRAIN_PROOF = object()


class CostLedgerDrained:
    """Proof that outbox drain already ran outside any main-pool session.

    Construct only via ``drain_cost_ledger_before_reconcile`` — required by
    ``reconcile_turn_cost_ledger`` so call sites cannot silently skip drain.
    """

    __slots__ = ()

    def __init__(self, _proof: object = None) -> None:
        if _proof is not _DRAIN_PROOF:
            raise TypeError(
                "Call drain_cost_ledger_before_reconcile() before opening a "
                "main-pool session; do not construct CostLedgerDrained directly."
            )


async def drain_cost_ledger_before_reconcile(
    *,
    conversation_id: str | None = None,
    message_id: str | None = None,
) -> CostLedgerDrained:
    """Drain shared ``cost_ledger_outbox`` before reading the turn's spend.

    Always drains pending rows — not gated on ``queue.running`` — so finalize
    sees cross-worker outbox rows even if this process has not started its
    background loop (tests / edge). Best-effort: failures are logged and the
    proof is still returned so reconcile can proceed.
    """
    try:
        from agentcore.billing.cost_ledger_queue import get_cost_ledger_queue

        await get_cost_ledger_queue().drain_once()
    except Exception:  # noqa: BLE001 — drain best-effort; reconcile still runs
        logger.warning(
            "cost.ledger_drain_before_reconcile_failed",
            conversation_id=conversation_id,
            message_id=message_id,
            exc_info=True,
        )
    return CostLedgerDrained(_DRAIN_PROOF)


async def reconcile_turn_cost_ledger(
    session: AsyncSession,
    *,
    drained: CostLedgerDrained,
    user_id: str,
    conversation_id: str,
    message_id: str | None,
    cost_runs: list[dict[str, Any]],
    trace_id: str | None = None,
) -> list[dict[str, Any]]:
    """Persist the turn's leftover spend and return the authoritative per-run rows.

    ``drained`` must come from ``drain_cost_ledger_before_reconcile`` called
    **before** this session was opened (drain uses the telemetry pool).

    Steps (after drain):
    1. Fold ``cost_calls`` for ``message_id`` into per-run rows.
    2. Write a summary line for any ``cost_runs`` whose ``run_id`` has no call
       details yet (vision / drain race) — the run's lump becomes one call row.
    3. Return the folded per-run rows (payroll shape) for ``cost.recorded``.
    """
    if not isinstance(drained, CostLedgerDrained):
        raise TypeError(
            "drained must be CostLedgerDrained from drain_cost_ledger_before_reconcile()"
        )
    if not cost_runs and not message_id:
        return []

    repo = CostLedgerRepository(session)
    if not message_id:
        return list(cost_runs)

    rows = await repo.list_for_message(message_id, user_id=user_id)
    known = {row.run_id for row in rows}
    orphans = [
        row
        for row in cost_runs
        if isinstance(row, dict) and row.get("run_id") and str(row["run_id"]) not in known
    ]
    if orphans:
        await repo.record_run_summaries(
            user_id=user_id,
            agent_id=conversation_id,
            message_id=message_id,
            runs=orphans,
            trace_id=trace_id,
        )
        rows = await repo.list_for_message(message_id, user_id=user_id)

    return [asdict(row) for row in rows]
