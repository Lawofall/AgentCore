"""Platform leaf — one operator key behind the ``platform/`` route prefix.

平台代付只认一组 ``PLATFORM_API_KEY`` / ``PLATFORM_BASE_URL``：本 leaf 在每次
调用时经 ``platform_llm_credentials()`` 取那对凭据，并按 (api_key, base_url)
缓存底层 HTTP 客户端。目录 id 即上游 id，不再做 ``upstream_model`` 改写。
"""

from __future__ import annotations

from collections.abc import AsyncIterator

from agentcore.llm.provider.dispatch import ProtocolDispatchProvider, build_credential_leaf
from agentcore.llm.provider.protocol import LLMChunk, LLMRequest, LLMResponse

_LeafKey = tuple[str, str]  # (api_key, base_url)


class PlatformProvider:
    """Router leaf for ``PLATFORM_PROVIDER_SENTINEL`` — credentials follow the model."""

    def __init__(self) -> None:
        self._leaves: dict[_LeafKey, ProtocolDispatchProvider] = {}

    @property
    def name(self) -> str:
        return "platform"

    @property
    def display_name(self) -> str:
        return "平台"

    @property
    def base_url(self) -> str | None:
        # Per-model upstream; no single leaf URL until a request picks a model.
        from agentcore.config import settings

        return (settings.platform_base_url or "").rstrip("/") or None

    def clone(self) -> PlatformProvider:
        """Independent leaf cache (coordination drive ownership)."""
        return PlatformProvider()

    async def close(self) -> None:
        for leaf in self._leaves.values():
            await leaf.close()
        self._leaves.clear()

    def _leaf_for(self, model: str) -> ProtocolDispatchProvider:
        # Lazy import: provider package init must not pull resolve → credentials → profiles.
        from agentcore.llm.resolve import platform_llm_credentials

        mid = (model or "").strip()
        creds = platform_llm_credentials(model=mid or None)
        if creds is None:
            from agentcore.core.errors import LLMError

            label = mid or "(empty)"
            raise LLMError(
                f"平台模型 {label} 无可用凭据，请检查 PLATFORM_API_KEY 配置"
            )
        key: _LeafKey = (creds.api_key, creds.base_url)
        leaf = self._leaves.get(key)
        if (
            leaf is None
            or leaf._api_key != creds.api_key
            or leaf._base_url.rstrip("/") != creds.base_url.rstrip("/")
        ):
            leaf = build_credential_leaf(
                name="platform",
                api_key=creds.api_key,
                base_url=creds.base_url,
                extra_headers=creds.extra_headers,
                display_name="平台",
            )
            self._leaves[key] = leaf
        return leaf

    async def complete(self, request: LLMRequest) -> LLMResponse:
        leaf = self._leaf_for(request.model)
        return await leaf.complete(request)

    def stream(self, request: LLMRequest) -> AsyncIterator[LLMChunk]:
        leaf = self._leaf_for(request.model)
        return leaf.stream(request)
