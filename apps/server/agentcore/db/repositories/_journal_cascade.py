"""Cascade-delete helpers for ``turn_journal`` rows."""

from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.db.models import Message, TurnJournalRow


async def delete_journal_after(
    session: AsyncSession, agent_id: str, *, after_created_at: datetime
) -> None:
    """Drop journal rows of an agent's messages created strictly after a point."""
    await session.execute(
        delete(TurnJournalRow).where(
            TurnJournalRow.turn_id.in_(
                select(Message.id).where(
                    Message.agent_id == agent_id,
                    Message.created_at > after_created_at,
                )
            )
        )
    )


async def delete_journal_for_message(
    session: AsyncSession, agent_id: str, message_id: str
) -> None:
    """Drop one message's journal rows, agent-scoped so a cross-tenant id touches nothing."""
    await session.execute(
        delete(TurnJournalRow).where(
            TurnJournalRow.turn_id == message_id,
            TurnJournalRow.agent_id == agent_id,
        )
    )
