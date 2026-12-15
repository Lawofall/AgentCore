"""SQLAlchemy ORM model definitions, split by domain.

This ORM is the single source of truth for the AgentCore schema; structure is
applied via Alembic migrations (``alembic check`` must report zero drift).
"""

from ._helpers import _new_uuid
from .admin_audit import AdminAuditLog
from .admin_mfa import AdminMfa
from .agents import (
    AGENT_MESSAGE_ROLES,
    AGENT_MESSAGE_STATUSES,
    Agent,
    AgentMessage,
)
from .auth import Credentials, RefreshToken, UserLlmProvider
from .billing import CostCall, CostLedgerOutbox
from .devices import PushDeviceRow
from .email_auth import EmailChallenge
from .llm_profiles import LlmModelProfile
from .mcp import UserMcpOauthPending, UserMcpServer
from .notices import ProductNoticeDismissalRow, ProductNoticeRow
from .search import PlatformSearchUse, UserSearchProvider
from .users import User

__all__ = [
    "AGENT_MESSAGE_ROLES",
    "AGENT_MESSAGE_STATUSES",
    "AdminAuditLog",
    "AdminMfa",
    "Agent",
    "AgentMessage",
    "CostCall",
    "CostLedgerOutbox",
    "Credentials",
    "EmailChallenge",
    "LlmModelProfile",
    "PlatformSearchUse",
    "ProductNoticeDismissalRow",
    "ProductNoticeRow",
    "PushDeviceRow",
    "RefreshToken",
    "User",
    "UserLlmProvider",
    "UserMcpOauthPending",
    "UserMcpServer",
    "UserSearchProvider",
    "_new_uuid",
]
