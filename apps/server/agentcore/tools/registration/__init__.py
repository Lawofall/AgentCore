"""Declarative tool registration metadata."""

from __future__ import annotations

from agentcore.tools.registration.meta import (
    AUDIENCE_BOTH,
    AUDIENCE_CEO,
    AUDIENCE_CEO_ONLY,
    AUDIENCE_WORKER,
    AUDIENCE_WORKER_ONLY,
    CeoWire,
    FileProductsContract,
    ToolRegistration,
    ToolSurface,
    declared_tool_name,
    declared_tool_schema,
    instantiate_declared,
    read_static_schema,
    tool_registration,
)

__all__ = [
    "AUDIENCE_BOTH",
    "AUDIENCE_CEO",
    "AUDIENCE_CEO_ONLY",
    "AUDIENCE_WORKER",
    "AUDIENCE_WORKER_ONLY",
    "CeoWire",
    "FileProductsContract",
    "ToolRegistration",
    "ToolSurface",
    "declared_tool_name",
    "declared_tool_schema",
    "instantiate_declared",
    "read_static_schema",
    "tool_registration",
]
