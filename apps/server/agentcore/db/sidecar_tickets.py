"""Ticketed desktop sidecar must not open local Postgres.

Cloud API processes never bind folders/account ContextVars. Desktop injects
narrow tickets for the turn tree (双模式工作区 · 岔路 B). Opening a session
while either ticket is bound is a contract leak — fail immediately instead of
hanging on ``localhost:5432``.
"""

from __future__ import annotations


def sidecar_narrow_tickets_bound() -> bool:
    """True when this task has an account narrow ticket bound."""
    from agentcore.account.credentials import get_account_credentials

    return get_account_credentials() is not None


def raise_if_sidecar_local_db_forbidden() -> None:
    if not sidecar_narrow_tickets_bound():
        return
    from agentcore.db.errors import SidecarLocalDbForbiddenError

    raise SidecarLocalDbForbiddenError(
        "ticketed sidecar must not open local Postgres"
    )
