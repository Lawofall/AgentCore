"""Cross-domain cleanup for a 注销 (deleted) account.

Shared by the two deletion paths — self-service (``DELETE /v1/auth/me``) and admin
(``DELETE /v1/admin/users/{id}``). Reclaims everything the account owns outside the
auth domain so the two destructive paths never drift apart.
"""

from agentcore.agents.repository import AgentRepository
from agentcore.db.repositories import (
    LlmModelProfileRepository,
    UserLlmProviderRepository,
)
from agentcore.db.repositories.mcp_servers import UserMcpServerRepository
from agentcore.db.repositories.search import UserSearchProviderRepository


async def cleanup_account_resources(
    user_id: str,
    *,
    conversations: AgentRepository,
    llm_providers: UserLlmProviderRepository,
    llm_profiles: LlmModelProfileRepository | None = None,
) -> None:
    """Reclaim everything a 注销 account owns outside the auth domain.

    Soft-deletes the user's agents/conversations, drops all BYOK providers,
    search providers, model profiles, and MCP servers. Each step is independently
    idempotent. The append-only cost ledger and platform search-count ledger are
    intentionally untouched.
    """
    await conversations.soft_delete_all_for_user(user_id)
    await llm_providers.delete_all_for_user(user_id)
    await UserSearchProviderRepository(conversations._session).delete_all_for_user(user_id)
    if llm_profiles is not None:
        await llm_profiles.delete_all_for_user(user_id)
    else:
        from agentcore.db.repositories.llm_profiles import LlmModelProfileRepository as _Repo

        await _Repo(conversations._session).delete_all_for_user(user_id)
    await UserMcpServerRepository(conversations._session).delete_all_for_user(user_id)
