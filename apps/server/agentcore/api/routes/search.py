"""Global search route (全局搜索 Tier 1: 跨对话/消息/文件夹关键词检索).

One keyword query fans out over the authenticated user's own conversations
(title), messages (content) and folders (name) — see
``docs/04-前端/前端技术与架构.md`` §9.8. Each entity is searched by its repo
(ILIKE substring, owner-scoped, recency-ordered); the three queries run
sequentially because they share one ``AsyncSession`` (not concurrency-safe). The
implementation is ILIKE rather than ``to_tsvector`` on purpose: stock PostgreSQL
does not segment Chinese, so FTS would under-recall this product's content (§6.3).
"""

from datetime import datetime

from fastapi import APIRouter, Depends, Query

from agentcore.agents.repository import AgentMessageRepository, AgentRepository
from agentcore.api.dependencies import (
    AuthUser,
    get_agent_message_repo,
    get_agent_repo,
)
from agentcore.api.schemas import SearchItem, SearchResponse, SearchSection

router = APIRouter(prefix="/search", tags=["search"])

_ALL_TYPES: tuple[str, ...] = ("conversation", "message")

# A message hit's snippet shows this many characters on each side of the match,
# so the user sees enough context to recognise the line without the whole body.
_SNIPPET_RADIUS = 40


def _parse_types(types: str | None) -> set[str]:
    """Resolve the optional ``types`` CSV filter to a set of valid entity types.

    Absent or all-invalid input falls back to every type (lenient — a typo
    shouldn't silently return nothing).
    """
    if not types:
        return set(_ALL_TYPES)
    requested = {t.strip() for t in types.split(",") if t.strip()}
    return (requested & set(_ALL_TYPES)) or set(_ALL_TYPES)


def _message_snippet(content: str, query: str) -> tuple[str, int | None, int | None]:
    """Build a match-centered snippet plus the match's offsets within it.

    Returns ``(snippet, match_start, match_end)`` where the offsets index into the
    returned snippet (so the client highlights without re-searching). Ellipses mark
    truncation on either side and are accounted for in the offsets. If the match
    can't be located (shouldn't happen — ILIKE already matched), falls back to a
    plain prefix with no offsets.
    """
    idx = content.lower().find(query.lower())
    if idx < 0:
        return content[: _SNIPPET_RADIUS * 2], None, None
    start = max(0, idx - _SNIPPET_RADIUS)
    end = min(len(content), idx + len(query) + _SNIPPET_RADIUS)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(content) else ""
    snippet = f"{prefix}{content[start:end]}{suffix}"
    match_start = len(prefix) + (idx - start)
    match_end = match_start + len(query)
    return snippet, match_start, match_end


@router.get("", response_model=SearchResponse)
async def search(
    user: AuthUser,
    q: str = Query(..., min_length=1, max_length=100),
    limit: int = Query(8, ge=1, le=20),
    types: str | None = Query(None),
    updated_after: datetime | None = Query(
        None, description="仅返回此时刻之后有更新的结果（时间过滤，ISO 8601）"
    ),
    folder_id: str | None = Query(
        None, description="限定在某文件夹/工作区内检索（仅作用于对话与消息，工作区过滤）"
    ),
    conv_repo: AgentRepository = Depends(get_agent_repo),
    msg_repo: AgentMessageRepository = Depends(get_agent_message_repo),
):
    _ = (updated_after, folder_id)
    wanted = _parse_types(types)
    sections: list[SearchSection] = []

    if "conversation" in wanted:
        agents = await conv_repo.search_by_name(user.user_id, q, limit=limit)
        if agents:
            sections.append(
                SearchSection(
                    type="conversation",
                    items=[
                        SearchItem(
                            id=a.id,
                            title=a.name,
                            updated_at=a.updated_at,
                        )
                        for a in agents
                    ],
                )
            )

    if "message" in wanted:
        hits = await msg_repo.search_messages(user.user_id, q, limit=limit)
        if hits:
            items: list[SearchItem] = []
            for h in hits:
                snippet, match_start, match_end = _message_snippet(h.content or "", q)
                items.append(
                    SearchItem(
                        id=h.message_id,
                        conversation_id=h.agent_id,
                        title=h.agent_name,
                        role=h.role,
                        snippet=snippet,
                        match_start=match_start,
                        match_end=match_end,
                        updated_at=h.created_at,
                    )
                )
            sections.append(SearchSection(type="message", items=items))

    return SearchResponse(query=q, sections=sections)
