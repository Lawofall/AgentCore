"""drop the IM layer: chats / messages / social graph

Revision ID: e4c9b2d7f1a6
Revises: b7c2e4f9a1d3
Create Date: 2026-12-07 02:00:00.000000

Why: the IM layer never served a step of the product loop (说 · 组 · 看 · 拍 · 收).
人↔人 chat lost to WeChat by construction — an empty social graph is worse than no
social graph — and the one thing that *did* serve the loop (the account-level
realtime firehose) never belonged to IM in the first place. It now lives in
``agentcore.realtime`` and is untouched by this migration.

Dropped:
- ``chat_messages`` / ``chat_members`` / ``chats`` — the conversation surface
  (DM, 内测全员群, 官方号 broadcast channel).
- ``friend_requests`` / ``friendships`` — friend graph + its request state machine.
- ``user_blocks`` / ``user_directory_settings`` — block list and the
  discoverable / who_can_dm / who_can_friend privacy axes.

Product announcements do NOT need the official chat: ``product_notices``
(``GET /v1/notices/active``) is the single source of truth for banner / modal /
inbox, and was already the system of record the official channel copied from.

Dev-stage cut-over: this migration is deliberately destructive and irreversible —
chat history and friend relations are not preserved. Account rows, notebooks,
conversations, files and collaboration-desk membership (``folder_members``) are
untouched.
"""
from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e4c9b2d7f1a6"
down_revision: str | None = "b7c2e4f9a1d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Child → parent order matters: chat_members / chat_messages hold FKs to chats,
# 且 chat_members.last_read_message_id 指向 chat_messages——先删 chat_messages
# 会被这条边挡住，故 chat_members 必须排在 chat_messages 之前。
# friend_requests references nothing but is dropped with its sibling.
_TABLES = (
    "chat_members",
    "chat_messages",
    "chats",
    "friend_requests",
    "friendships",
    "user_blocks",
    "user_directory_settings",
)


def upgrade() -> None:
    for table in _TABLES:
        op.drop_table(table, if_exists=True)


def downgrade() -> None:
    raise NotImplementedError(
        "The IM layer is removed by design (see docs/05-平台与运维/消息IM.md); "
        "restoring it is a code change, not a migration."
    )
