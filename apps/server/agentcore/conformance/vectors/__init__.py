"""Curated conformance vectors — representative SSE event sequences (前端技术与架构 §十 SSE 与协议一致性).

Built with the REAL event builders (:mod:`agentcore.runtime.events`). Split by scenario
under this package (``single_agent`` / ``gates`` / ``multi_agent/``
/ ``mcp`` / ``resume_reload``); protocol vectors aggregate here as ``VECTORS``.
Export protocol goldens via
``python -m agentcore.conformance.export``.
"""

from __future__ import annotations

from collections.abc import Callable

from agentcore.runtime.events import SSEEvent

from .gates import VECTORS as _GATES
from .interactions import VECTORS as _INTERACTIONS
from .mcp import VECTORS as _MCP
from .resume_reload import VECTORS as _RESUME_RELOAD
from .single_agent import VECTORS as _SINGLE_AGENT

VECTORS: dict[str, tuple[str, Callable[[], list[SSEEvent]]]] = {
    **_SINGLE_AGENT,
    **_GATES,
    **_INTERACTIONS,
    **_MCP,
    **_RESUME_RELOAD,
}

# Harness still loads these; export writes ``preview: false`` so #/preview / shoot skip.
