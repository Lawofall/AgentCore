"""Cascade-delete helpers for ``turn_stream_state`` rows."""

from datetime import datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.db.models import Message, TurnStreamStateRow


async def delete_stream_state_for_agent(
    session: AsyncSession, agent_id: str
) -> None:
    """Drop every in-flight snapshot whose turn is a message of this agent."""
    await session.execute(
        delete(TurnStreamStateRow).where(
            TurnStreamStateRow.turn_id.in_(
                select(Message.id).where(Message.agent_id == agent_id)
            )
        )
    )


async def delete_stream_state_after(
    session: AsyncSession, agent_id: str, *, after_created_at: datetime
) -> None:
    """Drop snapshots of an agent's messages created strictly after a point."""
    await session.execute(
        delete(TurnStreamStateRow).where(
            TurnStreamStateRow.turn_id.in_(
                select(Message.id).where(
                    Message.agent_id == agent_id,
                    Message.created_at > after_created_at,
                )
            )
        )
    )


async def delete_stream_state_for_message(
    session: AsyncSession, agent_id: str, message_id: str
) -> None:
    """Drop one message's snapshots, agent-scoped so a cross-tenant id touches nothing."""
    await session.execute(
        delete(TurnStreamStateRow).where(
            TurnStreamStateRow.turn_id.in_(
                select(Message.id).where(
                    Message.id == message_id,
                    Message.agent_id == agent_id,
                )
            )
        )
    )
