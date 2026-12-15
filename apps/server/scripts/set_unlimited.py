"""Toggle an account's ``is_unlimited`` flag (平台自有 Key 白名单).

Run from ``apps/server``::

    uv run python scripts/set_unlimited.py alice@example.com --unlimited
    uv run python scripts/set_unlimited.py alice@example.com --no-unlimited
"""

from __future__ import annotations

import argparse
import asyncio
import sys

from agentcore.db import async_session_factory
from agentcore.db.repositories import UserRepository


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Toggle a user's is_unlimited flag.")
    p.add_argument("email", help="target account email")
    p.add_argument(
        "--unlimited",
        action=argparse.BooleanOptionalAction,
        required=True,
        help="mark the account as platform-key whitelisted (--no-unlimited clears)",
    )
    return p.parse_args()


async def _run(args: argparse.Namespace) -> None:
    async with async_session_factory() as session:
        users = UserRepository(session)
        user = await users.get_by_email(args.email)
        if user is None:
            print(f"user {args.email!r} not found", file=sys.stderr)
            raise SystemExit(1)

        await users.set_account_flags(user.user_id, is_unlimited=args.unlimited)
        user = await users.get_by_id(user.user_id)
        assert user is not None
        print(f"updated {args.email!r} (id={user.user_id})")
        print(f"  is_unlimited: {user.is_unlimited}")


if __name__ == "__main__":
    asyncio.run(_run(_parse_args()))
