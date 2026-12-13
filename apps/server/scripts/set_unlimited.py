"""Toggle an account's ``is_unlimited`` flag (平台自有 Key 白名单).

Operator tool for marking an internal/trusted account that may draw on the
deployment's own key instead of bringing its own. The spend caps this flag used
to short-circuit were retired (成本配额与计费.md §〇·八), so the flag is the only
thing left to set.

Run from ``apps/server``::

    # let this account use the platform key without configuring a BYOK key
    uv run python scripts/set_unlimited.py alice --unlimited

    # back to the default (own key required unless a platform catalog covers it)
    uv run python scripts/set_unlimited.py alice --no-unlimited
"""

from __future__ import annotations

import argparse
import asyncio
import sys

from agentcore.db import async_session_factory
from agentcore.db.repositories import UserRepository


def _parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Toggle a user's is_unlimited flag.")
    p.add_argument("username", help="target account username")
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
        user = await users.get_by_username(args.username)
        if user is None:
            print(f"user {args.username!r} not found", file=sys.stderr)
            raise SystemExit(1)

        await users.set_account_flags(user.user_id, is_unlimited=args.unlimited)
        user = await users.get_by_id(user.user_id)
        print(f"updated {args.username!r} (id={user.user_id})")
        print(f"  is_unlimited: {user.is_unlimited}")


if __name__ == "__main__":
    asyncio.run(_run(_parse_args()))
