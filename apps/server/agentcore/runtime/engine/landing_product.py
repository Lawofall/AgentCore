"""Attempt-level target path extractor for file-landing tools."""

from __future__ import annotations

from agentcore.tools.file_products import LANDING_TOOLS
from agentcore.workspace._paths import sanitize_write_relpath

__all__ = ["landing_tool_path_from_args"]


def _relpath_from_arg(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip().replace("\\", "/")
    if not cleaned:
        return None
    return sanitize_write_relpath(cleaned)


def _batch_landing_path(args: dict) -> str | None:
    ops = args.get("operations")
    if not isinstance(ops, list):
        return None
    for item in ops:
        if not isinstance(item, dict):
            continue
        op = str(item.get("op") or "").strip()
        if op in {"move", "copy"}:
            path = _relpath_from_arg(item.get("destination"))
            if path:
                return path
        elif op in {"delete", "mkdir"}:
            path = _relpath_from_arg(item.get("path"))
            if path:
                return path
    return None


def landing_tool_path_from_args(tool_name: str, args: dict | None) -> str | None:
    """Return a landing tool's target relative path from its call arguments."""
    if not isinstance(args, dict) or tool_name not in LANDING_TOOLS:
        return None
    if tool_name == "file_batch":
        return _batch_landing_path(args)
    return _relpath_from_arg(args.get("file_path"))
