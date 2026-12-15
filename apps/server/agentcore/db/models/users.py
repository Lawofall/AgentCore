"""User identity: the account row and its profile fields.

No social graph lives here. Blocks, directory privacy (who-can-DM / who-can-find),
friendships and friend requests were removed with the IM layer: collaboration is
membership of a folder desk, and "look someone up to invite them" is a plain
account lookup, not a user-to-user relationship.
"""

from datetime import datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    String,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column

from agentcore.db.base import Base

from ._helpers import _new_uuid

# --- Users ---
# Primary key is user_id. Other tables keep a bare ``user_id``: 注销 leaves
# this row in place, so a user foreign key would not delete the account.


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role in ('user', 'admin')", name="ck_users_role"),
        CheckConstraint("status in ('active', 'disabled')", name="ck_users_status"),
        CheckConstraint(
            "autonomy_policy in ('read', 'folder', 'computer', 'full')",
            name="ck_users_autonomy_policy",
        ),
    )

    user_id: Mapped[str] = mapped_column(
        PG_UUID(as_uuid=False), primary_key=True, default=_new_uuid
    )
    # Primary login identifier (verified at signup; unique & required).
    # On self-service / admin deletion, anonymized to ``deleted_<user_id>@deleted.invalid``
    # so the original inbox can be re-registered while the cost ledger stays intact.
    email: Mapped[str] = mapped_column(String(255), unique=True)
    display_name: Mapped[str] = mapped_column(String(200), server_default=text("''"))
    role: Mapped[str] = mapped_column(String(20), default="user", server_default=text("'user'"))
    status: Mapped[str] = mapped_column(
        String(20), default="active", server_default=text("'active'")
    )
    # Operator/trusted-account flag: allows drawing on the deployment's own key.
    is_unlimited: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    # Last-picked boundary (安全权限与治理). Written when the person picks a
    # boundary in the composer; seeds conversation.permission_axes. Never-picked
    # is computer. Not a settings default.
    autonomy_policy: Mapped[str] = mapped_column(
        String(32), default="computer", server_default=text("'computer'")
    )
    # Account web_search selection. NULL = platform SearXNG (metered). A uuid
    # points at user_search_providers (own DeepSeek; not metered).
    search_provider_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), nullable=True
    )
    # Starred assembly. New conversations snapshot this id. NULL until the
    # first assembly is seeded. Changing the star does not move old chats.
    default_assembly_id: Mapped[str | None] = mapped_column(
        PG_UUID(as_uuid=False), nullable=True
    )
    # Leftover tray-hide keys. Listing always shows official 完整.
    hidden_capability_recipes: Mapped[list] = mapped_column(
        JSONB,
        nullable=False,
        default=list,
        server_default=text("'[]'::jsonb"),
    )
    # Catalog refs (@platform/… / @byok/…) kept off composer pickers.
    # Full catalog still lists them; inference is unchanged.
    # Platform rows default on; this list is the opt-out.
    hidden_model_refs: Mapped[list] = mapped_column(
        JSONB,
        nullable=False,
        default=list,
        server_default=text("'[]'::jsonb"),
    )
    # BYOK catalog refs a person opened onto composer pickers.
    # Empty = none of the connected-provider rows enter the picker.
    # Settings · 模型 is the inventory; this list is the shortlist.
    enabled_model_refs: Mapped[list] = mapped_column(
        JSONB,
        nullable=False,
        default=list,
        server_default=text("'[]'::jsonb"),
    )
    # BYOK catalog ref → display name. Platform rows are not writable.
    # Overlay onto GET /models display_name; inference still uses the wire id.
    model_display_names: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    # BYOK catalog refs this account declared as native-multimodal.
    # SKU table is still the default; a ref here is the LiteLLM-style override.
    # Process-local image rejects still win. Platform refs are never stored.
    vision_accept_refs: Mapped[list] = mapped_column(
        JSONB,
        nullable=False,
        default=list,
        server_default=text("'[]'::jsonb"),
    )
    # Last composer pick (main / worker / reasoning_effort / context_budget)
    # plus knobs_by_model. Seeds new chats. Null = follow the starred assembly.
    composer_model_override: Mapped[dict | None] = mapped_column(
        JSONB, nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=text("now()"), onupdate=datetime.now
    )
    # Client IP captured at registration (加强可查). NULL for seeded accounts.
    registration_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Self-service / admin account deletion (注销账户). NULL = live account; a timestamp
    # marks deletion. On delete the row is soft-deleted + anonymized
    # (email → "deleted_<id>@deleted.invalid") so the original inbox frees up for
    # re-registration, while the append-only cost ledger stays intact.
    # Distinct from `status='disabled'` (admin-disabled, recoverable): a deleted
    # account is terminal. `get_current_user` refuses non-active users, so deletion
    # also sets status='disabled' to kill live tokens on the next request.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


