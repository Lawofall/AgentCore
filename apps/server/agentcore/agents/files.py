"""File-native storage for Agent profiles, on-demand memories, and shared memory.

Layout (per-user isolated, zero-cache direct disk reads):
    <home>/users/<user_id>/
    ├── SHARED.md                 (L1 global shared always-injected)
    ├── agents/
    │   ├── master/
    │   │   ├── AGENT.md          (L2 Master Agent living profile)
    │   │   └── memory/*.md       (L3 Master Agent on-demand memories)
    │   └── <agent_id>/
    │       ├── AGENT.md          (L2 Agent living profile)
    │       └── memory/*.md       (L3 Agent on-demand memories)
    ├── attachments/              (Saved pasted images / local attachments)
    └── .trash/<agent_id>/        (Soft-deleted Agent archive directories)

Also provides an in-process ``PathLockManager`` for serializing concurrent writes to
the same file path or Git repository across parallel background Agents.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import time
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, AsyncIterator

from agentcore.tools.switchboard import normalize_disabled_tools

_DEFAULT_AGENT_MD = "# {name}\n\n"
_DEFAULT_SHARED_MD = ""
_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]+$")
_FRONTMATTER_RE = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)
_DESC_LINE_RE = re.compile(r"^[ \t]*description[ \t]*:[ \t]*(.+?)[ \t]*$", re.MULTILINE)

MAX_INDEXED_MEMORIES = 30
ROSTER_PREVIEW_CHARS = 300
MIN_AGENT_MAX_STEPS = 5
MAX_AGENT_MAX_STEPS = 100

_MCP_MODES = frozenset({"inherit", "selected", "none"})

DEFAULT_AGENT_CONFIG: dict[str, Any] = {
    "model_override": None,
    "workspace_dir": None,
    "disabled_tools": [],
    "mcp_mode": "inherit",
    "mcp_server_ids": [],
    "inject_shared_memory": True,
    "allow_cross_agent_read": True,
    "master_accessible": True,
    "max_steps": None,
}


@dataclass(frozen=True, slots=True)
class IndexedDoc:
    """One on-demand Markdown entry (agent memory) with its trigger description."""

    name: str
    rel_path: str
    abs_path: Path
    description: str
    mtime: float
    size_bytes: int


def default_agentcore_home() -> Path:
    """Resolve root data directory for file-native agent archives (``~/.agentcore``)."""
    override = (os.environ.get("AGENTCORE_HOME") or "").strip()
    if override:
        return Path(override).expanduser().resolve()
    return (Path.home() / ".agentcore").resolve()


def default_workspace_dir() -> Path:
    """Resolve the global default working directory shared by all Agents."""
    override = (os.environ.get("AGENTCORE_WORKSPACE_DIR") or "").strip()
    if override:
        root = Path(override).expanduser().resolve()
    else:
        root = (Path.home() / "Documents" / "AgentCore").resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def _validate_segment(value: str, *, label: str) -> str:
    cleaned = (value or "").strip()
    if not cleaned or cleaned in (".", "..") or not _SAFE_SEGMENT_RE.match(cleaned):
        raise ValueError(f"Invalid {label}: {value!r}")
    return cleaned


def _normalize_rel_path(rel_path: str) -> str:
    raw = (rel_path or "").replace("\\", "/").strip().lstrip("/")
    if not raw or "\x00" in raw:
        raise ValueError(f"Invalid relative path: {rel_path!r}")
    parts = [p for p in raw.split("/") if p]
    if not parts or any(p in (".", "..") for p in parts):
        raise ValueError(f"Path traversal rejected: {rel_path!r}")
    return "/".join(parts)


def _assert_within(root: Path, target: Path) -> Path:
    resolved_root = root.resolve()
    resolved_target = target.resolve()
    try:
        resolved_target.relative_to(resolved_root)
    except ValueError as exc:
        raise ValueError(f"Path escapes boundary: {target}") from exc
    return resolved_target


def parse_markdown_description(content: str, *, max_chars: int = 160) -> str:
    """Extract frontmatter ``description`` or fall back to the first non-empty line/heading."""
    text = content or ""
    fm = _FRONTMATTER_RE.match(text)
    if fm:
        m = _DESC_LINE_RE.search(fm.group(1))
        if m:
            raw = m.group(1).strip()
            if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in ("'", '"'):
                raw = raw[1:-1].strip()
            if raw:
                return raw[:max_chars]
        body = text[fm.end() :]
    else:
        body = text

    for line in body.splitlines():
        stripped = line.strip()
        if not stripped or stripped == "---":
            continue
        cleaned = stripped.lstrip("#").strip()
        if cleaned:
            return cleaned[:max_chars]
    return ""


def _truncate_preview(text: str, max_chars: int) -> str:
    cleaned = (text or "").strip()
    if max_chars <= 0 or len(cleaned) <= max_chars:
        return cleaned
    return cleaned[:max_chars].rstrip() + "…[已截断]"


def _sanitize_model_slot(slot: object) -> dict[str, Any] | None:
    if isinstance(slot, dict) and isinstance(slot.get("model"), str) and slot["model"].strip():
        origin = "platform" if slot.get("origin") == "platform" else "byok"
        pid = slot.get("provider_id")
        return {
            "origin": origin,
            "model": slot["model"].strip(),
            "provider_id": str(pid).strip() if origin == "byok" and pid else None,
        }
    return None


def _sanitize_str_list(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if isinstance(item, str):
            val = item.strip()
            if val and val not in seen:
                seen.add(val)
                out.append(val)
    return out


def sanitize_agent_config(raw: object, *, is_master: bool = False) -> dict[str, Any]:
    """Normalize a per-Agent ``config.json`` dict with complete defaults."""
    data = raw if isinstance(raw, dict) else {}
    ws_raw = data.get("workspace_dir")
    workspace_dir = ws_raw.strip() if isinstance(ws_raw, str) and ws_raw.strip() else None

    mcp_mode = data.get("mcp_mode")
    if not isinstance(mcp_mode, str) or mcp_mode not in _MCP_MODES:
        mcp_mode = "inherit"
    mcp_server_ids = _sanitize_str_list(data.get("mcp_server_ids")) if mcp_mode == "selected" else []

    raw_steps = data.get("max_steps")
    max_steps: int | None = None
    if isinstance(raw_steps, int) and not isinstance(raw_steps, bool):
        max_steps = max(MIN_AGENT_MAX_STEPS, min(raw_steps, MAX_AGENT_MAX_STEPS))

    inject_shared = (
        bool(data["inject_shared_memory"])
        if isinstance(data.get("inject_shared_memory"), bool)
        else True
    )
    allow_cross = (
        True
        if is_master
        else (
            bool(data["allow_cross_agent_read"])
            if isinstance(data.get("allow_cross_agent_read"), bool)
            else True
        )
    )
    master_accessible = (
        True
        if is_master
        else (
            bool(data["master_accessible"])
            if isinstance(data.get("master_accessible"), bool)
            else True
        )
    )

    return {
        "model_override": _sanitize_model_slot(data.get("model_override")),
        "workspace_dir": workspace_dir,
        "disabled_tools": list(normalize_disabled_tools(data.get("disabled_tools"))),
        "mcp_mode": mcp_mode,
        "mcp_server_ids": mcp_server_ids,
        "inject_shared_memory": inject_shared,
        "allow_cross_agent_read": allow_cross,
        "master_accessible": master_accessible,
        "max_steps": max_steps,
    }


def sparse_agent_config(raw: object, *, is_master: bool = False) -> dict[str, Any]:
    """Return only fields that diverge from :data:`DEFAULT_AGENT_CONFIG`."""
    full = sanitize_agent_config(raw, is_master=is_master)
    return {k: v for k, v in full.items() if v != DEFAULT_AGENT_CONFIG[k]}


class AgentFileStore:
    """Zero-cache direct-disk store for ``SHARED.md`` and ``agents/``."""

    def __init__(self, base_dir: Path | None = None) -> None:
        self._base_dir = (base_dir or default_agentcore_home()).resolve()

    @property
    def base_dir(self) -> Path:
        return self._base_dir

    # --- Directory resolvers ---

    def user_root(self, user_id: str) -> Path:
        uid = _validate_segment(user_id, label="user_id")
        return _assert_within(self._base_dir, self._base_dir / "users" / uid)

    def shared_md_path(self, user_id: str) -> Path:
        return self.user_root(user_id) / "SHARED.md"

    def agents_root(self, user_id: str) -> Path:
        return self.user_root(user_id) / "agents"

    def attachments_dir(self, user_id: str) -> Path:
        return self.user_root(user_id) / "attachments"

    def trash_dir(self, user_id: str) -> Path:
        return self.user_root(user_id) / ".trash"

    def settings_path(self, user_id: str) -> Path:
        return self.user_root(user_id) / "settings.json"

    def read_user_settings(self, user_id: str) -> dict[str, Any]:
        """Read per-user local Agent settings (``workspace_dir``, ``master_model``)."""
        path = self.settings_path(user_id)
        if not path.is_file():
            return {}
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}
        return raw if isinstance(raw, dict) else {}

    def write_user_settings(self, user_id: str, data: dict[str, Any]) -> dict[str, Any]:
        self.ensure_user_layout(user_id)
        path = self.settings_path(user_id)
        cleaned: dict[str, Any] = {}
        ws = data.get("workspace_dir")
        if isinstance(ws, str) and ws.strip():
            cleaned["workspace_dir"] = ws.strip()
        for slot_key in ("default_model", "master_model"):
            sanitized = _sanitize_model_slot(data.get(slot_key))
            if sanitized is not None:
                cleaned[slot_key] = sanitized
        path.write_text(json.dumps(cleaned, ensure_ascii=False, indent=2), encoding="utf-8")
        return cleaned

    def agent_config_path(
        self, user_id: str, agent_id: str, *, is_master: bool = False
    ) -> Path:
        return self.agent_dir(user_id, agent_id, is_master=is_master) / "config.json"

    def read_agent_config(
        self, user_id: str, agent_id: str, *, is_master: bool = False
    ) -> dict[str, Any]:
        """Read per-Agent ``config.json`` (zero-cache) normalized with full defaults."""
        path = self.agent_config_path(user_id, agent_id, is_master=is_master)
        if not path.is_file():
            return sanitize_agent_config({}, is_master=is_master)
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raw = {}
        return sanitize_agent_config(raw, is_master=is_master)

    def has_custom_agent_config(
        self, user_id: str, agent_id: str, *, is_master: bool = False
    ) -> bool:
        return bool(
            sparse_agent_config(
                self.read_agent_config(user_id, agent_id, is_master=is_master),
                is_master=is_master,
            )
        )

    def write_agent_config(
        self,
        user_id: str,
        agent_id: str,
        data: dict[str, Any],
        *,
        is_master: bool = False,
    ) -> dict[str, Any]:
        """Write sparse overrides to ``agents/{master|<id>}/config.json``."""
        self.ensure_agent_layout(user_id, agent_id, name="", is_master=is_master)
        full = sanitize_agent_config(data, is_master=is_master)
        sparse = sparse_agent_config(full, is_master=is_master)
        path = self.agent_config_path(user_id, agent_id, is_master=is_master)
        if not sparse:
            if path.is_file():
                path.unlink()
        else:
            path.write_text(json.dumps(sparse, ensure_ascii=False, indent=2), encoding="utf-8")
        return full

    def update_agent_config(
        self,
        user_id: str,
        agent_id: str,
        patch: dict[str, Any],
        *,
        is_master: bool = False,
    ) -> dict[str, Any]:
        current = self.read_agent_config(user_id, agent_id, is_master=is_master)
        merged = {**current, **patch}
        return self.write_agent_config(user_id, agent_id, merged, is_master=is_master)

    def get_agent_model_override(
        self, user_id: str, agent_id: str, *, is_master: bool = False
    ) -> dict[str, Any] | None:
        return self.read_agent_config(user_id, agent_id, is_master=is_master)["model_override"]

    def set_agent_model_override(
        self,
        user_id: str,
        agent_id: str,
        slot: dict[str, Any] | None,
        *,
        is_master: bool = False,
    ) -> dict[str, Any] | None:
        updated = self.update_agent_config(
            user_id, agent_id, {"model_override": slot}, is_master=is_master
        )
        return updated["model_override"]

    def resolve_workspace_dir(self, user_id: str) -> Path:
        """Resolve this user's effective global default working directory."""
        cfg = self.read_user_settings(user_id)
        custom = cfg.get("workspace_dir")
        if isinstance(custom, str) and custom.strip():
            root = Path(os.path.expanduser(custom.strip())).resolve()
            root.mkdir(parents=True, exist_ok=True)
            return root
        return default_workspace_dir()

    def resolve_agent_workspace_dir(
        self, user_id: str, agent_id: str, *, is_master: bool = False
    ) -> Path:
        """Resolve an Agent's effective working directory (per-Agent override → global default)."""
        cfg = self.read_agent_config(user_id, agent_id, is_master=is_master)
        custom = cfg.get("workspace_dir")
        if isinstance(custom, str) and custom.strip():
            root = Path(os.path.expanduser(custom.strip())).resolve()
            root.mkdir(parents=True, exist_ok=True)
            return root
        return self.resolve_workspace_dir(user_id)

    def agent_dir(self, user_id: str, agent_id: str, *, is_master: bool = False) -> Path:
        folder = "master" if is_master else _validate_segment(agent_id, label="agent_id")
        return _assert_within(self.agents_root(user_id), self.agents_root(user_id) / folder)

    def agent_md_path(self, user_id: str, agent_id: str, *, is_master: bool = False) -> Path:
        return self.agent_dir(user_id, agent_id, is_master=is_master) / "AGENT.md"

    def agent_memory_dir(self, user_id: str, agent_id: str, *, is_master: bool = False) -> Path:
        return self.agent_dir(user_id, agent_id, is_master=is_master) / "memory"

    # --- Initialization ---

    def ensure_user_layout(self, user_id: str) -> Path:
        root = self.user_root(user_id)
        (root / "agents").mkdir(parents=True, exist_ok=True)
        (root / "attachments").mkdir(parents=True, exist_ok=True)
        shared = self.shared_md_path(user_id)
        if not shared.exists():
            shared.write_text(_DEFAULT_SHARED_MD, encoding="utf-8")
        return root

    def ensure_agent_layout(
        self,
        user_id: str,
        agent_id: str,
        *,
        name: str,
        is_master: bool = False,
        initial_md: str | None = None,
    ) -> Path:
        self.ensure_user_layout(user_id)
        adir = self.agent_dir(user_id, agent_id, is_master=is_master)
        (adir / "memory").mkdir(parents=True, exist_ok=True)
        agent_md = adir / "AGENT.md"
        if not agent_md.exists():
            content = initial_md if initial_md is not None else _DEFAULT_AGENT_MD.format(name=name)
            agent_md.write_text(content, encoding="utf-8")
        elif initial_md is not None:
            agent_md.write_text(initial_md, encoding="utf-8")
        return adir

    # --- L1: SHARED.md ---

    def read_shared_md(self, user_id: str) -> str:
        path = self.shared_md_path(user_id)
        if not path.is_file():
            return ""
        return path.read_text(encoding="utf-8")

    def write_shared_md(self, user_id: str, content: str) -> Path:
        self.ensure_user_layout(user_id)
        path = self.shared_md_path(user_id)
        path.write_text(content, encoding="utf-8")
        return path

    # --- L2 & L3: AGENT.md + memory/*.md ---

    def read_agent_md(self, user_id: str, agent_id: str, *, is_master: bool = False) -> str:
        path = self.agent_md_path(user_id, agent_id, is_master=is_master)
        if not path.is_file():
            return ""
        return path.read_text(encoding="utf-8")

    def read_agent_md_preview(
        self,
        user_id: str,
        agent_id: str,
        *,
        is_master: bool = False,
        max_chars: int = ROSTER_PREVIEW_CHARS,
    ) -> str:
        return _truncate_preview(
            self.read_agent_md(user_id, agent_id, is_master=is_master), max_chars
        )

    def write_agent_md(
        self, user_id: str, agent_id: str, content: str, *, is_master: bool = False
    ) -> Path:
        self.ensure_agent_layout(user_id, agent_id, name="", is_master=is_master)
        path = self.agent_md_path(user_id, agent_id, is_master=is_master)
        path.write_text(content, encoding="utf-8")
        return path

    def list_agent_memories(
        self,
        user_id: str,
        agent_id: str,
        *,
        is_master: bool = False,
        max_items: int = MAX_INDEXED_MEMORIES,
    ) -> tuple[list[IndexedDoc], int]:
        mdir = self.agent_memory_dir(user_id, agent_id, is_master=is_master)
        return _scan_markdown_dir(mdir, prefix="memory", max_items=max_items)

    def read_agent_file(
        self, user_id: str, agent_id: str, rel_path: str, *, is_master: bool = False
    ) -> str:
        norm = _normalize_rel_path(rel_path)
        adir = self.agent_dir(user_id, agent_id, is_master=is_master)
        target = _assert_within(adir, adir / norm)
        if not target.is_file():
            raise FileNotFoundError(f"Agent file not found: {norm}")
        return target.read_text(encoding="utf-8")

    def write_agent_file(
        self,
        user_id: str,
        agent_id: str,
        rel_path: str,
        content: str,
        *,
        is_master: bool = False,
    ) -> Path:
        norm = _normalize_rel_path(rel_path)
        if norm != "AGENT.md" and not norm.startswith("memory/"):
            raise ValueError(f"Only AGENT.md and memory/*.md may be written: {norm!r}")
        self.ensure_agent_layout(user_id, agent_id, name="", is_master=is_master)
        adir = self.agent_dir(user_id, agent_id, is_master=is_master)
        target = _assert_within(adir, adir / norm)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return target

    def delete_agent_memory(
        self, user_id: str, agent_id: str, rel_path: str, *, is_master: bool = False
    ) -> bool:
        norm = _normalize_rel_path(rel_path)
        if not norm.startswith("memory/"):
            raise ValueError(f"Only memory/* files may be deleted: {norm!r}")
        adir = self.agent_dir(user_id, agent_id, is_master=is_master)
        target = _assert_within(adir, adir / norm)
        if not target.is_file():
            return False
        target.unlink()
        return True

    def trash_agent_dir(self, user_id: str, agent_id: str) -> Path | None:
        """Move a deleted non-master Agent's archive dir into ``.trash/``.

        Never touches deliverables created inside the global business workspace.
        """
        src = self.agent_dir(user_id, agent_id, is_master=False)
        if not src.exists():
            return None
        tdir = self.trash_dir(user_id)
        tdir.mkdir(parents=True, exist_ok=True)
        dest = _assert_within(tdir, tdir / _validate_segment(agent_id, label="agent_id"))
        if dest.exists():
            dest = _assert_within(tdir, tdir / f"{agent_id}_{int(time.time())}")
        shutil.move(str(src), str(dest))
        return dest


def _scan_markdown_dir(
    directory: Path, *, prefix: str, max_items: int
) -> tuple[list[IndexedDoc], int]:
    """Scan ``*.md`` under ``directory`` sorted by mtime desc (most recent first)."""
    if not directory.is_dir():
        return [], 0
    candidates: list[tuple[float, int, Path]] = []
    for path in directory.rglob("*.md"):
        if not path.is_file():
            continue
        try:
            st = path.stat()
        except OSError:
            continue
        candidates.append((st.st_mtime, st.st_size, path))

    total = len(candidates)
    candidates.sort(key=lambda item: item[0], reverse=True)
    docs: list[IndexedDoc] = []
    for mtime, size_bytes, path in candidates[:max_items]:
        rel = path.relative_to(directory).as_posix()
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            text = ""
        docs.append(
            IndexedDoc(
                name=path.stem,
                rel_path=f"{prefix}/{rel}",
                abs_path=path,
                description=parse_markdown_description(text),
                mtime=mtime,
                size_bytes=size_bytes,
            )
        )
    return docs, total


# --- In-process path / Git repo write serialization ---


def _normalize_lock_key(path: Path) -> str:
    resolved = str(path.resolve())
    return resolved.lower() if os.name == "nt" else resolved


def find_git_root(path: Path) -> Path | None:
    """Walk upward from ``path`` to locate enclosing Git repository root, if any."""
    cur = path.resolve()
    if cur.is_file():
        cur = cur.parent
    for candidate in (cur, *cur.parents):
        if (candidate / ".git").exists():
            return candidate
    return None


class PathLockManager:
    """In-process ``asyncio.Lock`` registry keyed by canonical path or Git root."""

    def __init__(self) -> None:
        self._locks: dict[str, asyncio.Lock] = {}

    def _get(self, key: str) -> asyncio.Lock:
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        return lock

    @asynccontextmanager
    async def lock_path(self, path: Path | str) -> AsyncIterator[None]:
        key = f"path:{_normalize_lock_key(Path(path))}"
        async with self._get(key):
            yield

    @asynccontextmanager
    async def lock_git_repo(self, path: Path | str) -> AsyncIterator[None]:
        target = Path(path)
        root = find_git_root(target) or target.resolve()
        key = f"git:{_normalize_lock_key(root)}"
        async with self._get(key):
            yield


_default_file_store: AgentFileStore | None = None
path_locks = PathLockManager()


def get_agent_file_store() -> AgentFileStore:
    global _default_file_store
    if _default_file_store is None:
        _default_file_store = AgentFileStore()
    return _default_file_store
