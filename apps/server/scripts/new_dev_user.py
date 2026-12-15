"""Mint one fresh local user so a maintainer can walk the new-account path again.

Run from ``apps/server``::

    uv run python scripts/new_dev_user.py
    uv run python scripts/new_dev_user.py --display-name 演练

Refuses unless ``DEBUG=true``.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import secrets
import sys

from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.config import settings
from agentcore.core.errors import ValidationError
from agentcore.core.logging import get_logger
from agentcore.db import async_session_factory
from agentcore.db.models import User
from agentcore.db.repositories import (
    CredentialsRepository,
    UserRepository,
)
from agentcore.security import hash_password

logger = get_logger(__name__)

_MIN_PASSWORD_LENGTH = 8
_ALLOCATE_ATTEMPTS = 16


def assert_local_debug(*, debug: bool) -> None:
    """Fail closed when this process is not a local debug config."""
    if debug:
        return
    print(
        "refusing: new_dev_user.py only runs when DEBUG=true (local). "
        "It does not mint accounts on a production config.",
        file=sys.stderr,
    )
    raise SystemExit(2)


def generate_fresh_password() -> str:
    return secrets.token_urlsafe(12)


def require_password(password: str) -> str:
    if len(password) < _MIN_PASSWORD_LENGTH:
        print(
            f"password must be at least {_MIN_PASSWORD_LENGTH} characters",
            file=sys.stderr,
        )
        raise SystemExit(2)
    return password


def read_display_name(argv: list[str] | None = None) -> str | None:
    parser = argparse.ArgumentParser(
        description="Mint a fresh local user (DEBUG=true only)."
    )
    parser.add_argument(
        "--display-name",
        default="",
        help="Nickname shown in chats. Empty uses the email local part.",
    )
    name = parser.parse_args(argv).display_name.strip()
    return name or None


async def allocate_fresh_email(users: UserRepository) -> str:
    for _ in range(_ALLOCATE_ATTEMPTS):
        candidate = f"dev_{secrets.token_hex(4)}@localhost.local"
        if await users.get_by_email(candidate) is None:
            return candidate
    raise ValidationError("注册繁忙，请稍后重试")


async def mint_fresh_user(
    *,
    session: AsyncSession,
    users: UserRepository,
    creds: CredentialsRepository,
    password: str,
    display_name: str | None = None,
) -> User:
    email = await allocate_fresh_email(users)
    nickname = (display_name or "").strip()
    user = await users.create(
        email=email,
        display_name=nickname if nickname else email.split("@", 1)[0],
        role="user",
        commit=False,
    )
    await creds.create(
        user_id=user.user_id,
        password_hash=hash_password(password),
        commit=False,
    )
    await session.commit()
    return user


async def _run(password: str, display_name: str | None) -> User:
    async with async_session_factory() as session:
        users = UserRepository(session)
        return await mint_fresh_user(
            session=session,
            users=users,
            creds=CredentialsRepository(session),
            password=password,
            display_name=display_name,
        )


def main(argv: list[str] | None = None) -> None:
    assert_local_debug(debug=settings.debug)
    display_name = read_display_name(argv)
    password = require_password(os.environ.get("DEV_FRESH_PASSWORD") or generate_fresh_password())
    user = asyncio.run(_run(password, display_name))
    print(f"created user {user.email!r} (id={user.user_id})")
    print(f"password: {password}")
    print("log in with the email.")


if __name__ == "__main__":
    main()
