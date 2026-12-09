"""Lightweight pre-delivery finish_guard hook (single-agent).

Fence rework and multi-agent delivery_verdict honesty checks are retired.
The hook remains as a clean no-op seam so react_loop can attach future checks
without restructuring the termination path.
"""

from __future__ import annotations

from typing import Any


def finish_guard(
    content: str,
    *,
    citation_count: int = 0,
    check_citations: bool = True,
    delivery_verdict: Any = None,
    overview_max_chars: int | None = None,
) -> list[str]:
    """Return rework directives before ending a turn; empty list accepts."""
    _ = (content, citation_count, check_citations, delivery_verdict, overview_max_chars)
    return []


def format_guard_steer(reworks: list[str]) -> str:
    """Format rework items as one ``[系统提示]`` block (empty -> empty string)."""
    if not reworks:
        return ""
    items = "\n".join(f"- {r}" for r in reworks)
    return f"[系统提示]\n{items}"
