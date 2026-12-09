"""Tools-surface size observation (COST-004).

Multi-agent coordination tool gating (replan / cancel_worker) has been retired.
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING

from agentcore.core.logging import get_logger

if TYPE_CHECKING:
    from agentcore.tools.registry import ToolRegistry

logger = get_logger(__name__)

_CJK_TOKENS_PER_CHAR = (0.65, 1.0)
_OTHER_TOKENS_PER_CHAR = (1 / 4.5, 1 / 3.0)


def _is_cjk(char: str) -> bool:
    code = ord(char)
    return (
        0x3000 <= code <= 0x9FFF
        or 0xF900 <= code <= 0xFAFF
        or 0xFF00 <= code <= 0xFFEF
    )


def _token_band(*, cjk_chars: int, other_chars: int) -> tuple[int, int]:
    low = cjk_chars * _CJK_TOKENS_PER_CHAR[0] + other_chars * _OTHER_TOKENS_PER_CHAR[0]
    high = cjk_chars * _CJK_TOKENS_PER_CHAR[1] + other_chars * _OTHER_TOKENS_PER_CHAR[1]
    return round(low), round(high)


def observe_tools_offered(
    tools: ToolRegistry,
    *,
    scope: str,
    tool_defs: list[dict] | None = None,
) -> None:
    """COST-004: log tools-surface JSON size (observe-only)."""
    defs = tool_defs
    if defs is None:
        defs = tools.get_openai_definitions() if tools.count > 0 else []
    if not defs:
        logger.info(
            "cost.tools_offered",
            scope=scope,
            tool_count=0,
            total_chars=0,
            cjk_chars=0,
            approx_tokens_low=0,
            approx_tokens_high=0,
            per_tool={},
        )
        return
    per_tool: dict[str, int] = {}
    total = 0
    cjk = 0
    for d in defs:
        name = (d.get("function") or {}).get("name") or d.get("name") or "?"
        raw = json.dumps(d, ensure_ascii=False)
        per_tool[str(name)] = len(raw)
        total += len(raw)
        cjk += sum(1 for char in raw if _is_cjk(char))
    low, high = _token_band(cjk_chars=cjk, other_chars=total - cjk)
    logger.info(
        "cost.tools_offered",
        scope=scope,
        tool_count=len(defs),
        total_chars=total,
        cjk_chars=cjk,
        approx_tokens_low=low,
        approx_tokens_high=high,
        per_tool=per_tool,
    )
