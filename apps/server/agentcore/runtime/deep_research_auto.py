"""深度研究自治 — session-level autonomy flag loader.

只认会话显式 ``deep_research_auto`` 旗标；权限配方不再蕴含本自治。
"""

from __future__ import annotations


async def load_deep_research_auto_state(conversation_id: str) -> bool:
    """Load the ``deep_research_auto`` flag for a conversation; missing ⇒ ``False``."""
    if not (conversation_id or "").strip():
        return False
    try:
        from agentcore.db.base import async_session_factory
        from agentcore.db.repositories import ConversationRepository

        async with async_session_factory() as session:
            conv = await ConversationRepository(session).get_by_id_unscoped(
                conversation_id
            )
            if not conv:
                return False
            return bool(getattr(conv, "deep_research_auto", False))
    except Exception:  # noqa: BLE001 — turn path must not die on optional flag load
        return False
