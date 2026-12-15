"""Create or promote an admin user (production bootstrap).

Run from ``apps/server``::

    uv run python scripts/create_admin.py admin@example.com

The password comes from the ``ADMIN_PASSWORD`` env var, or is prompted for
(hidden input) when unset. Safe to re-run:
- a non-existent user is created with role ``admin``;
- an existing non-admin user is promoted to ``admin``;
- a password is only set when the user has none (existing passwords are kept).
"""

from __future__ import annotations

import asyncio
import getpass
import os
import sys

from agentcore.auth.email_codes import normalize_email
from agentcore.core.errors import ValidationError
from agentcore.db import async_session_factory
from agentcore.db.repositories import CredentialsRepository, UserRepository
from agentcore.security import hash_password

_MIN_PASSWORD_LENGTH = 8


async def _create_admin(email: str, password: str) -> None:
    async with async_session_factory() as session:
        users = UserRepository(session)
        creds = CredentialsRepository(session)

        user = await users.get_by_email(email)
        if user is None:
            display = email.split("@", 1)[0]
            user = await users.create(email=email, display_name=display, role="admin")
            print(f"created admin {email!r} (id={user.user_id})")
        elif user.role != "admin":
            await users.set_role(user.user_id, "admin")
            print(f"promoted {email!r} to admin (id={user.user_id})")
        else:
            print(f"{email!r} is already an admin (id={user.user_id})")

        if not user.is_unlimited:
            await users.set_account_flags(user.user_id, is_unlimited=True)
            print(f"marked {email!r} is_unlimited (platform key allowed)")

        if await creds.get_by_user_id(user.user_id) is None:
            await creds.create(user_id=user.user_id, password_hash=hash_password(password))
            print(f"set password for {email!r}")
        else:
            print(f"{email!r} already has a password (left unchanged)")

    print("\nadmin ready.")


def _read_args() -> tuple[str, str]:
    if len(sys.argv) != 2 or not sys.argv[1].strip():
        print("usage: python scripts/create_admin.py <email>", file=sys.stderr)
        raise SystemExit(2)
    try:
        email = normalize_email(sys.argv[1])
    except ValidationError as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(2) from None

    password = os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Admin password: ")
    if len(password) < _MIN_PASSWORD_LENGTH:
        print(
            f"password must be at least {_MIN_PASSWORD_LENGTH} characters",
            file=sys.stderr,
        )
        raise SystemExit(2)
    return email, password


if __name__ == "__main__":
    addr, pw = _read_args()
    asyncio.run(_create_admin(addr, pw))
