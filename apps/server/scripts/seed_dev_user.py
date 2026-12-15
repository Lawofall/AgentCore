"""Seed an idempotent local dev user so you can log in without going through
email verification signup.

Run from ``apps/server``::

    uv run python scripts/seed_dev_user.py

Credentials default to ``dev@localhost.local`` / ``devpassword`` and can be
overridden via ``DEV_EMAIL`` (or legacy ``DEV_USERNAME``) / ``DEV_PASSWORD``.
"""

from __future__ import annotations

import asyncio
import os

from agentcore.db import async_session_factory
from agentcore.db.repositories import CredentialsRepository, UserRepository
from agentcore.security import hash_password

DEFAULT_EMAIL = "dev@localhost.local"
DEFAULT_PASSWORD = "devpassword"  # noqa: S105 - dev seed value, not a real secret
DEFAULT_ROLE = "user"


async def seed() -> None:
    raw = os.environ.get("DEV_EMAIL") or os.environ.get("DEV_USERNAME") or DEFAULT_EMAIL
    email = raw.strip().lower()
    if "@" not in email:
        email = f"{email}@localhost.local"
    password = os.environ.get("DEV_PASSWORD", DEFAULT_PASSWORD)
    role = os.environ.get("DEV_ROLE", DEFAULT_ROLE)

    async with async_session_factory() as session:
        users = UserRepository(session)
        creds = CredentialsRepository(session)

        user = await users.get_by_email(email)
        if user is None:
            user = await users.create(
                email=email,
                display_name="Dev",
                role=role,
            )
            print(f"created user {email!r} (id={user.user_id}, role={role})")
        else:
            print(f"user {email!r} already exists (id={user.user_id})")

        if await creds.get_by_user_id(user.user_id) is None:
            await creds.create(
                user_id=user.user_id,
                password_hash=hash_password(password),
            )
            print(f"created credentials for {email!r}")
        else:
            print(f"credentials for {email!r} already exist (unchanged)")

    print(
        "\ndev user ready. Put these in apps/desktop/.env.local for auto-login:\n"
        f"  VITE_DEV_EMAIL={email}\n"
        f"  VITE_DEV_PASSWORD={password}"
    )


if __name__ == "__main__":
    asyncio.run(seed())
