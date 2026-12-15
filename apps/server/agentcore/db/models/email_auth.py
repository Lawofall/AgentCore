"""Email verification challenges for signup and password reset.

Register is verify-then-create: ``send-code`` issues a hashed 6-digit challenge
for an unclaimed inbox; ``verify`` submits code + password to create the account
atomically so an attacker cannot squat ``users.email``.
"""

from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from agentcore.db.base import Base

from ._helpers import _new_uuid


class EmailChallenge(Base):
    """One active 6-digit challenge per (purpose, email). Hash only; never plaintext."""

    __tablename__ = "email_challenges"
    __table_args__ = (
        CheckConstraint(
            "purpose in ('register', 'password_reset')",
            name="ck_email_challenges_purpose",
        ),
        UniqueConstraint("purpose", "email", name="uq_email_challenges_purpose_email"),
        Index("ix_email_challenges_user_id", "user_id"),
    )

    id: Mapped[str] = mapped_column(
        PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid
    )
    purpose: Mapped[str] = mapped_column(String(32))
    email: Mapped[str] = mapped_column(String(255))
    user_id: Mapped[str | None] = mapped_column(PG_UUID(as_uuid=False), nullable=True)
    code_hash: Mapped[str] = mapped_column(String(255))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, server_default=text("0"))
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()"), onupdate=datetime.now
    )
