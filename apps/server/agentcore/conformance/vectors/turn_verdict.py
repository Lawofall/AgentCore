"""Conformance vectors placeholder for turnOutcome sidecar."""

from __future__ import annotations

from collections.abc import Callable

from agentcore.runtime.events import SSEEvent

VECTORS: dict[str, tuple[str, Callable[[], list[SSEEvent]]]] = {}
