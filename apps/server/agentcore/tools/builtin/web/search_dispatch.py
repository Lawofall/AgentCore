"""Run one resolved search target in-process."""

from __future__ import annotations

from dataclasses import dataclass

from agentcore.core.net import EgressError
from agentcore.search.choice import DEEPSEEK, SearchTarget
from agentcore.tools.builtin.web.deepseek import DeepSeekBackend
from agentcore.tools.builtin.web.search_backend import (
    SearchBackend,
    SearchResult,
    get_search_backend,
)


@dataclass
class SearchDispatch:
    results: list[SearchResult]
    backend: SearchBackend | None


async def dispatch_search(
    target: SearchTarget,
    query: str,
    *,
    max_results: int,
    on_phase,
    language: str | None,
) -> SearchDispatch:
    """Execute ``target`` in this process. Proxy targets belong on the inference hop."""
    if target.kind == "platform":
        backend = get_search_backend()
        results = await backend.search(
            query, max_results=max_results, on_phase=on_phase, language=language
        )
        return SearchDispatch(results, backend)

    if target.protocol != DEEPSEEK or not target.api_key:
        raise EgressError("DeepSeek 搜索未配置 API Key")
    owned: SearchBackend = DeepSeekBackend(target.api_key, target.base_url or None)
    try:
        results = await owned.search(
            query, max_results=max_results, on_phase=on_phase, language=language
        )
    finally:
        await owned.aclose()
    return SearchDispatch(results, owned)
