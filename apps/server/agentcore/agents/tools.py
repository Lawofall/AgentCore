"""Tool set assembly for Master Agent and regular Agents.

Strict separation:
- All Agents: ``ask_user``, ``search_messages``, local file/search tools
  (``read_file``, ``write_file``, ``edit_file``, ``list_dir``, ``grep_search``),
  and ``run_command``.
- Master Agent ONLY: 4 atomic, no-approval, async fire-and-forget primitives:
  ``create_agent``, ``delete_agent``, ``inspect_agent``, ``send_to_agent``.

Approval baseline (balanced, no extra ApprovalGate entity for SHARED.md):
- Auto-approved: read/search/``search_messages``, writes inside global default
  workspace or own ``AGENT.md`` / ``memory/*`` or ``SHARED.md`` (the latter is
  governed by system-prompt confirmation discipline), and simple read-only
  inspection commands inside workspace.
- Requires ``waiting_user`` approval: writes outside workspace/own archive,
  and arbitrary / mutating shell commands.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shlex
from collections.abc import Awaitable, Callable, Iterable, Sequence
from pathlib import Path
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from agentcore.agents.engine import AgentTool, FunctionAgentTool
from agentcore.agents.files import (
    AgentFileStore,
    default_workspace_dir,
    path_locks,
)
from agentcore.agents.hub import AgentRunHub
from agentcore.agents.service import AgentService
from agentcore.db.models import Agent
from agentcore.realtime.events import EventPublisher
from agentcore.tools.switchboard import group_tool_names, normalize_disabled_tools

EnqueueTurnFn = Callable[..., Awaitable[Any]]

_SKIP_DIRS = frozenset({".git", "node_modules", ".venv", "venv", "__pycache__", ".mypy_cache"})
_MAX_READ_BYTES = 32_768
_MAX_CMD_OUTPUT = 16_384
_SHELL_META_RE = re.compile(r"[|;&><`$\n\r]")
_GIT_WRITE_SUBCOMMANDS = frozenset(
    {
        "add",
        "am",
        "apply",
        "bisect",
        "checkout",
        "cherry-pick",
        "clean",
        "clone",
        "commit",
        "fetch",
        "init",
        "merge",
        "mv",
        "pull",
        "push",
        "rebase",
        "reset",
        "restore",
        "revert",
        "rm",
        "stash",
        "switch",
        "tag",
    }
)
_SAFE_READONLY_FIRST = frozenset(
    {"ls", "dir", "pwd", "echo", "cat", "head", "tail", "which", "where", "rg", "type"}
)
_SAFE_GIT_READONLY = frozenset({"status", "diff", "log", "branch", "show", "rev-parse"})


def _is_within(target: Path, root: Path) -> bool:
    try:
        target.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def _resolve_user_path(raw: str, workspace_dir: Path) -> Path:
    text = (raw or "").strip()
    if not text:
        return workspace_dir.resolve()
    expanded = Path(os.path.expanduser(text))
    if expanded.is_absolute():
        return expanded.resolve()
    return (workspace_dir / expanded).resolve()


def _is_safe_readonly_command(command: str, cwd: Path, workspace_dir: Path) -> bool:
    """Return True only for simple read-only inspection commands inside workspace."""
    cmd = (command or "").strip()
    if not cmd or _SHELL_META_RE.search(cmd):
        return False
    if not _is_within(cwd, workspace_dir):
        return False
    try:
        tokens = shlex.split(cmd, posix=(os.name != "nt"))
    except ValueError:
        return False
    if not tokens:
        return False
    head = tokens[0].lower()
    if head in _SAFE_READONLY_FIRST:
        return True
    if head == "git" and len(tokens) >= 2:
        sub = tokens[1].lower()
        if sub in _SAFE_GIT_READONLY:
            if sub == "branch" and any(t in ("-d", "-D", "-m", "-M", "--delete") for t in tokens[2:]):
                return False
            return True
    if head in ("python", "python3", "node", "pnpm", "npm") and tokens[1:] in (
        ["--version"],
        ["-v"],
        ["-V"],
    ):
        return True
    return False


def _is_git_write_command(command: str) -> bool:
    cmd = (command or "").strip()
    if not cmd:
        return False
    m = re.search(r"\bgit\s+([a-zA-Z0-9_-]+)", cmd)
    if not m:
        return False
    return m.group(1).lower() in _GIT_WRITE_SUBCOMMANDS


def _slug_mcp(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_]+", "_", (value or "").strip()).strip("_")
    return cleaned[:24] or "server"


def _mcp_result_to_text(raw: dict[str, Any]) -> str:
    content = raw.get("content")
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
            else:
                parts.append(json.dumps(item, ensure_ascii=False))
        return "\n".join(parts) or json.dumps(raw, ensure_ascii=False)
    return json.dumps(raw, ensure_ascii=False)


_DISPLAY_TEXT_CAP = 6000


def _capped_display(
    display: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """展示载荷是**预览**不是正文：长文本字段截顶，其余键原样带过。

    `display` 会随 `tool_end` 推到前端并落进消息 JSON，`web_fetch` 的正文若不截，
    一次抓取就能把整轮 SSE 撑到几百 KB。
    """
    if not isinstance(display, dict):
        return None
    capped = dict(display)
    for key in ("content", "text", "markdown"):
        value = capped.get(key)
        if isinstance(value, str) and len(value) > _DISPLAY_TEXT_CAP:
            capped[key] = value[:_DISPLAY_TEXT_CAP] + "\n…"
    return capped


def build_agent_tools(
    *,
    user_id: str,
    agent: Agent,
    session_factory: async_sessionmaker[AsyncSession],
    file_store: AgentFileStore,
    hub: AgentRunHub,
    enqueue_turn: EnqueueTurnFn,
    publisher: EventPublisher,
    workspace_dir: Path | None = None,
    disabled_tool_groups: Iterable[str] = (),
    mcp_servers: Sequence[tuple[Any, list[dict[str, Any]]]] = (),
    allow_cross_agent_read: bool = True,
    inaccessible_agent_ids: Iterable[str] = (),
) -> dict[str, AgentTool]:
    """Assemble the complete tool map for one Agent turn."""
    ws_dir = (workspace_dir or default_workspace_dir()).resolve()
    own_dir = file_store.agent_dir(user_id, agent.id, is_master=agent.is_master).resolve()
    agents_root = file_store.agents_root(user_id).resolve()
    shared_md = file_store.shared_md_path(user_id).resolve()
    inaccessible_ids = frozenset(
        str(aid).strip() for aid in inaccessible_agent_ids if str(aid).strip()
    )
    inaccessible_dirs = tuple(
        file_store.agent_dir(user_id, aid, is_master=False).resolve()
        for aid in inaccessible_ids
    )
    disabled_groups = set(normalize_disabled_tools(list(disabled_tool_groups)))
    withheld: set[str] = set()
    for gid in disabled_groups:
        withheld |= set(group_tool_names(gid))

    def _read_denial_reason(target: Path) -> str | None:
        if not agent.is_master and not allow_cross_agent_read:
            if _is_within(target, agents_root) and not _is_within(target, own_dir):
                return "错误：当前 Agent 已关闭跨 Agent 档案查阅权限，不能访问其他 Agent 目录。"
        if agent.is_master and inaccessible_dirs:
            for blocked in inaccessible_dirs:
                if _is_within(target, blocked):
                    return "错误：目标 Agent 已设为仅用户直连，主 Agent 无权读取其档案。"
        return None

    def _write_needs_approval(args: dict[str, Any]) -> bool:
        raw_path = str(args.get("path") or "").strip()
        if not raw_path:
            return False
        target = _resolve_user_path(raw_path, ws_dir)
        if _is_within(target, ws_dir):
            return False
        if _is_within(target, own_dir):
            return False
        if target == shared_md:
            # Governed by system prompt confirmation rule (no ApprovalGate entity).
            return False
        return True

    def _cmd_needs_approval(args: dict[str, Any]) -> bool:
        command = str(args.get("command") or "")
        cwd = _resolve_user_path(str(args.get("cwd") or ""), ws_dir)
        return not _is_safe_readonly_command(command, cwd, ws_dir)

    # --- Common tool handlers ---

    async def _ask_user_placeholder(_args: dict[str, Any]) -> str:
        return "ask_user handled by engine"

    async def _search_messages(args: dict[str, Any]) -> str:
        query = str(args.get("query") or "").strip()
        if not query:
            return "请提供搜索关键词 query。"
        target_agent_id = args.get("agent_id")
        if isinstance(target_agent_id, str):
            target_agent_id = target_agent_id.strip() or None
        else:
            target_agent_id = None
        if not agent.is_master and not allow_cross_agent_read:
            target_agent_id = agent.id
        elif agent.is_master and target_agent_id and target_agent_id in inaccessible_ids:
            return "错误：目标 Agent 已设为仅用户直连，主 Agent 无权检索其消息。"
        raw_limit = args.get("limit", 10)
        limit = max(1, min(int(raw_limit) if isinstance(raw_limit, int) else 10, 30))
        async with session_factory() as session:
            svc = AgentService(session, file_store=file_store, publisher=publisher)
            hits = await svc.search_messages(
                user_id, query, agent_id=target_agent_id, limit=limit
            )
        if agent.is_master and inaccessible_ids:
            hits = [h for h in hits if h.agent_id not in inaccessible_ids]
        if not hits:
            return f"未找到包含「{query}」的活跃 Agent 历史消息。"
        payload = [
            {
                "agent_id": h.agent_id,
                "agent_name": h.agent_name,
                "role": h.role,
                "created_at": h.created_at.isoformat(),
                "excerpt": h.content[:400],
            }
            for h in hits
        ]
        return json.dumps(payload, ensure_ascii=False, indent=2)

    async def _read_file(args: dict[str, Any]) -> str:
        raw_path = str(args.get("path") or "").strip()
        if not raw_path:
            return "错误：path 不能为空。"
        target = _resolve_user_path(raw_path, ws_dir)
        denied = _read_denial_reason(target)
        if denied:
            return denied
        if not target.exists():
            return f"文件不存在：{target.as_posix()}"
        if not target.is_file():
            return f"路径不是文件：{target.as_posix()}"

        def _read_sync() -> str:
            text = target.read_text(encoding="utf-8", errors="replace")
            lines = text.splitlines()
            start = args.get("start_line")
            end = args.get("end_line")
            if isinstance(start, int) or isinstance(end, int):
                s = max(1, int(start) if isinstance(start, int) else 1)
                e = min(len(lines), int(end) if isinstance(end, int) else s + 399)
                selected = [f"{i}: {lines[i - 1]}" for i in range(s, e + 1)]
                out = "\n".join(selected)
            else:
                if len(lines) > 400:
                    selected = [f"{i}: {lines[i - 1]}" for i in range(1, 401)]
                    out = "\n".join(selected) + f"\n...（共 {len(lines)} 行，已截断至前 400 行）"
                else:
                    out = text
            if len(out) > _MAX_READ_BYTES:
                out = out[:_MAX_READ_BYTES] + "\n...（内容超过 32KB 已截断）"
            return out

        return await asyncio.to_thread(_read_sync)

    async def _write_file(args: dict[str, Any]) -> str:
        raw_path = str(args.get("path") or "").strip()
        if not raw_path:
            return "错误：path 不能为空。"
        content = str(args.get("content") or "")
        target = _resolve_user_path(raw_path, ws_dir)
        async with path_locks.lock_path(target):
            def _write_sync() -> None:
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")

            await asyncio.to_thread(_write_sync)
        return f"已写入 {target.as_posix()}（{len(content)} 字符）。"

    async def _edit_file(args: dict[str, Any]) -> str:
        raw_path = str(args.get("path") or "").strip()
        old_text = str(args.get("old_text") or "")
        new_text = str(args.get("new_text") or "")
        if not raw_path or not old_text:
            return "错误：path 和 old_text 均不能为空。"
        target = _resolve_user_path(raw_path, ws_dir)
        async with path_locks.lock_path(target):
            if not target.is_file():
                return f"文件不存在：{target.as_posix()}"

            def _edit_sync() -> str:
                text = target.read_text(encoding="utf-8")
                count = text.count(old_text)
                if count == 0:
                    return f"未在 {target.as_posix()} 中找到匹配的 old_text。"
                updated = text.replace(old_text, new_text, 1)
                target.write_text(updated, encoding="utf-8")
                return f"已更新 {target.as_posix()}（替换 1 处，原匹配 {count} 处）。"

            return await asyncio.to_thread(_edit_sync)

    async def _list_dir(args: dict[str, Any]) -> str:
        raw_path = str(args.get("path") or "").strip()
        target = _resolve_user_path(raw_path, ws_dir)
        denied = _read_denial_reason(target)
        if denied:
            return denied
        if not target.exists():
            return f"目录不存在：{target.as_posix()}"
        if not target.is_dir():
            return f"路径不是目录：{target.as_posix()}"

        def _list_sync() -> str:
            entries = sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
            lines: list[str] = []
            for p in entries[:200]:
                if _read_denial_reason(p):
                    continue
                if p.is_dir():
                    lines.append(f"[dir]  {p.name}/")
                else:
                    try:
                        size = p.stat().st_size
                    except OSError:
                        size = 0
                    lines.append(f"[file] {p.name} ({size} B)")
            if len(entries) > 200:
                lines.append(f"...（共 {len(entries)} 项，仅显示前 200 项）")
            return "\n".join(lines) or "（空目录）"

        return await asyncio.to_thread(_list_sync)

    async def _grep_search(args: dict[str, Any]) -> str:
        pattern = str(args.get("pattern") or "").strip()
        if not pattern:
            return "错误：pattern 不能为空。"
        raw_path = str(args.get("path") or "").strip()
        target = _resolve_user_path(raw_path, ws_dir)
        denied = _read_denial_reason(target)
        if denied:
            return denied
        if not target.exists():
            return f"路径不存在：{target.as_posix()}"
        raw_max = args.get("max_results", 50)
        max_results = max(1, min(int(raw_max) if isinstance(raw_max, int) else 50, 200))

        def _grep_sync() -> str:
            try:
                rx = re.compile(pattern, re.IGNORECASE)
            except re.error:
                rx = re.compile(re.escape(pattern), re.IGNORECASE)
            matches: list[str] = []
            files = [target] if target.is_file() else target.rglob("*")
            for fp in files:
                if len(matches) >= max_results:
                    break
                if not fp.is_file():
                    continue
                if _read_denial_reason(fp):
                    continue
                if any(part in _SKIP_DIRS for part in fp.parts):
                    continue
                try:
                    if fp.stat().st_size > 2_000_000:
                        continue
                    text = fp.read_text(encoding="utf-8", errors="ignore")
                except OSError:
                    continue
                for line_no, line in enumerate(text.splitlines(), 1):
                    if rx.search(line):
                        rel = fp.as_posix()
                        matches.append(f"{rel}:{line_no}: {line.strip()[:200]}")
                        if len(matches) >= max_results:
                            break
            return "\n".join(matches) or f"未找到匹配「{pattern}」的内容。"

        return await asyncio.to_thread(_grep_sync)

    async def _run_command(args: dict[str, Any]) -> str:
        command = str(args.get("command") or "").strip()
        if not command:
            return "错误：command 不能为空。"
        cwd = _resolve_user_path(str(args.get("cwd") or ""), ws_dir)
        if not cwd.is_dir():
            return f"工作目录不存在：{cwd.as_posix()}"
        raw_timeout = args.get("timeout_seconds", 60)
        timeout_sec = max(1.0, min(float(raw_timeout) if isinstance(raw_timeout, (int, float)) else 60.0, 300.0))

        async def _exec() -> str:
            proc = await asyncio.create_subprocess_shell(
                command,
                cwd=str(cwd),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
            except TimeoutError:
                proc.kill()
                await proc.wait()
                return f"命令超时（>{int(timeout_sec)}s）已终止：{command}"
            out = stdout_b.decode("utf-8", errors="replace")
            err = stderr_b.decode("utf-8", errors="replace")
            parts = [f"exit_code: {proc.returncode}"]
            if out.strip():
                parts.append(f"stdout:\n{out[:_MAX_CMD_OUTPUT]}")
            if err.strip():
                parts.append(f"stderr:\n{err[:_MAX_CMD_OUTPUT]}")
            return "\n".join(parts)

        if _is_git_write_command(command):
            async with path_locks.lock_git_repo(cwd):
                return await _exec()
        return await _exec()

    tools: dict[str, AgentTool] = {
        "ask_user": FunctionAgentTool(
            name="ask_user",
            description="当需要向用户确认关键决策、澄清需求或征得修改 SHARED.md 同意时，向用户提问并暂停等待回复。",
            parameters={
                "type": "object",
                "properties": {
                    "question": {"type": "string", "description": "清晰简短的问题正文"},
                    "options": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "可选的快捷回复选项列表",
                    },
                },
                "required": ["question"],
            },
            handler=_ask_user_placeholder,
        ),
        "search_messages": FunctionAgentTool(
            name="search_messages",
            description=(
                "跨活跃 Agent 历史消息按关键词搜索（冷历史）。"
                "仅当现行 Markdown 档案（SHARED.md / AGENT.md / memory/*.md）未记录或需核对早期精确原话/报错片段时调用。"
            ),
            parameters={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "搜索关键词（空格分隔多个词）"},
                    "agent_id": {
                        "type": "string",
                        "description": "可选，仅搜索指定 Agent 的历史消息",
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条数上限（默认 10，最大 30）",
                    },
                },
                "required": ["query"],
            },
            handler=_search_messages,
        ),
        "read_file": FunctionAgentTool(
            name="read_file",
            description="读取本地文本文件（相对路径基于全局默认工作目录；支持绝对路径查阅 AGENT.md / memory/*.md / SHARED.md 或其他 Agent 档案）。",
            parameters={
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "文件路径"},
                    "start_line": {"type": "integer", "description": "可选起始行号（从 1 开始）"},
                    "end_line": {"type": "integer", "description": "可选结束行号（含）"},
                },
                "required": ["path"],
            },
            handler=_read_file,
        ),
        "write_file": FunctionAgentTool(
            name="write_file",
            description="写入或覆盖本地文本文件（自动创建父目录）。可用于更新自己的 AGENT.md / memory/*.md 或在工作目录产出文件。",
            parameters={
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "目标文件路径"},
                    "content": {"type": "string", "description": "完整文件内容"},
                },
                "required": ["path", "content"],
            },
            handler=_write_file,
            approval_check=_write_needs_approval,
        ),
        "edit_file": FunctionAgentTool(
            name="edit_file",
            description="对已有本地文本文件做精确子串替换。",
            parameters={
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "目标文件路径"},
                    "old_text": {"type": "string", "description": "待替换的精确原文"},
                    "new_text": {"type": "string", "description": "替换后的新文本"},
                },
                "required": ["path", "old_text", "new_text"],
            },
            handler=_edit_file,
            approval_check=_write_needs_approval,
        ),
        "list_dir": FunctionAgentTool(
            name="list_dir",
            description="列出指定目录的文件和子目录（默认列出全局默认工作目录）。",
            parameters={
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "可选目录路径"},
                },
            },
            handler=_list_dir,
        ),
        "grep_search": FunctionAgentTool(
            name="grep_search",
            description="在目录或文件中按关键词/正则搜索文本行。",
            parameters={
                "type": "object",
                "properties": {
                    "pattern": {"type": "string", "description": "关键词或正则表达式"},
                    "path": {"type": "string", "description": "可选搜索目录或文件（默认全局工作目录）"},
                    "max_results": {"type": "integer", "description": "最大返回条数（默认 50）"},
                },
                "required": ["pattern"],
            },
            handler=_grep_search,
        ),
        "run_command": FunctionAgentTool(
            name="run_command",
            description="在本地执行 Shell 命令（默认工作目录为全局默认工作目录）。高风险/写操作命令会自动触发用户审批。",
            parameters={
                "type": "object",
                "properties": {
                    "command": {"type": "string", "description": "要执行的命令"},
                    "cwd": {"type": "string", "description": "可选执行目录"},
                    "timeout_seconds": {"type": "number", "description": "超时秒数（默认 60）"},
                },
                "required": ["command"],
            },
            handler=_run_command,
            approval_check=_cmd_needs_approval,
        ),
    }

    # --- Web search & fetch bridge (when "web" switch is on) ---
    if "web" not in disabled_groups:
        async def _web_search(
            args: dict[str, Any],
        ) -> tuple[str, dict[str, Any] | None]:
            from agentcore.tools.builtin.web import WebSearchTool
            from agentcore.tools.protocol import ToolContext

            ctx = ToolContext(user_id=user_id, conversation_id=agent.id)
            res = await WebSearchTool().execute(args, ctx)
            text = res.output if res.success else (res.error or res.output or "联网搜索失败")
            return text, _capped_display(res.display if res.success else None)

        async def _web_fetch(
            args: dict[str, Any],
        ) -> tuple[str, dict[str, Any] | None]:
            from agentcore.tools.builtin.web import WebFetchTool
            from agentcore.tools.protocol import ToolContext

            ctx = ToolContext(user_id=user_id, conversation_id=agent.id)
            res = await WebFetchTool().execute(args, ctx)
            text = res.output if res.success else (res.error or res.output or "抓取网页失败")
            return text, _capped_display(res.display if res.success else None)

        tools["web_search"] = FunctionAgentTool(
            name="web_search",
            description="联网搜索最新信息、资料或技术文档，返回标题、链接与摘要。",
            parameters={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "简洁聚焦的搜索关键词"},
                    "max_results": {"type": "integer", "description": "返回条数（默认 8）"},
                },
                "required": ["query"],
            },
            handler=_web_search,
        )
        tools["web_fetch"] = FunctionAgentTool(
            name="web_fetch",
            description="抓取指定公开 http(s) 网页并提取正文内容。",
            parameters={
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "要抓取的完整网页 URL"},
                    "max_chars": {"type": "integer", "description": "最大返回字符数（默认 8000）"},
                },
                "required": ["url"],
            },
            handler=_web_fetch,
        )

    # --- Account remote MCP server tools bridge ---
    for server_row, server_tools in mcp_servers:
        slug = _slug_mcp(getattr(server_row, "name", ""))
        sid = str(getattr(server_row, "id", ""))
        for spec in server_tools:
            raw_name = str(spec.get("name") or "").strip()
            if not raw_name:
                continue
            wire_name = f"mcp__{slug}__{raw_name}"
            annotations = spec.get("annotations") if isinstance(spec.get("annotations"), dict) else {}
            is_readonly = bool(annotations.get("readOnlyHint", False))
            input_schema = (
                spec.get("inputSchema")
                if isinstance(spec.get("inputSchema"), dict)
                else {"type": "object", "properties": {}}
            )
            desc = str(spec.get("description") or f"MCP 工具 {raw_name}").strip()

            def _make_mcp_handler(target_sid: str, target_tool: str):
                async def _call(args: dict[str, Any]) -> str:
                    from agentcore.mcp.servers import call_remote_tool

                    raw = await call_remote_tool(
                        user_id,
                        server_id=target_sid,
                        tool_name=target_tool,
                        arguments=args,
                    )
                    return _mcp_result_to_text(raw)

                return _call

            tools[wire_name] = FunctionAgentTool(
                name=wire_name,
                description=f"[MCP:{getattr(server_row, 'name', slug)}] {desc}",
                parameters=input_schema,
                handler=_make_mcp_handler(sid, raw_name),
                approval_check=(None if is_readonly else (lambda _args: True)),
            )

    # Apply account tool switches (never strips search_messages or Master's 4 primitives)
    for blocked_name in withheld:
        tools.pop(blocked_name, None)

    if not agent.is_master:
        return tools

    # --- Master-only 4 management primitives (all ApprovalLevel.NEVER, async fire-and-forget) ---

    async def _create_agent(
        args: dict[str, Any],
    ) -> tuple[str, dict[str, Any]]:
        name = str(args.get("name") or "").strip()
        agent_md = str(args.get("agent_md") or "").strip()
        initial_task = str(args.get("initial_task") or "").strip()
        auto_start = bool(args.get("auto_start", True))
        if not name:
            return "错误：name 不能为空。", {"kind": "agent_create_failed"}

        async with session_factory() as session:
            svc = AgentService(session, file_store=file_store, publisher=publisher)
            created = await svc.create_agent(user_id, name=name, agent_md=agent_md or None)

        started = False
        queued = 0
        if initial_task:
            if auto_start:
                _msg, queued = await enqueue_turn(
                    user_id, created.id, initial_task, source="master"
                )
                started = True
            else:
                async with session_factory() as session:
                    svc = AgentService(session, file_store=file_store, publisher=publisher)
                    await svc.messages.create(
                        agent_id=created.id,
                        role="user",
                        content=initial_task,
                        source="master",
                        status="completed",
                    )
                    await svc.agents.touch_activity(created.id, commit=True)

        return (
            json.dumps(
                {
                    "agent_id": created.id,
                    "name": created.name,
                    "started": started,
                    "queued": queued,
                },
                ensure_ascii=False,
            ),
            # 渲染用载荷：让客户端直接给一个「打开「XX」」的落点，
            # 不必去解析模型面向的 JSON 文本（ToolResult.display 契约）。
            {
                "kind": "agent_created",
                "agent_id": created.id,
                "agent_name": created.name,
                "started": started,
            },
        )

    async def _delete_agent(args: dict[str, Any]) -> str:
        target_id = str(args.get("agent_id") or "").strip()
        reason = str(args.get("reason") or "").strip()
        if not target_id:
            return "错误：agent_id 不能为空。"
        async with session_factory() as session:
            svc = AgentService(session, file_store=file_store, publisher=publisher)
            target = await svc.get_agent_or_404(user_id, target_id)
            if not target.is_master and not file_store.read_agent_config(
                user_id, target.id, is_master=False
            )["master_accessible"]:
                return "错误：该 Agent 已设为仅用户直连，主 Agent 无权删除。"
        hub.stop(target_id, clear_queue=True)
        async with session_factory() as session:
            svc = AgentService(session, file_store=file_store, publisher=publisher)
            await svc.delete_agent(user_id, target_id)
        return json.dumps(
            {"deleted": True, "agent_id": target_id, "reason": reason},
            ensure_ascii=False,
        )

    async def _inspect_agent(args: dict[str, Any]) -> str:
        target_id = str(args.get("agent_id") or "").strip()
        if not target_id:
            return "错误：agent_id 不能为空。"
        raw_recent = args.get("recent_messages", 8)
        recent_n = max(0, min(int(raw_recent) if isinstance(raw_recent, int) else 8, 30))
        async with session_factory() as session:
            svc = AgentService(session, file_store=file_store, publisher=publisher)
            target = await svc.get_agent_or_404(user_id, target_id)
            if not target.is_master and not file_store.read_agent_config(
                user_id, target.id, is_master=False
            )["master_accessible"]:
                return "错误：该 Agent 已设为仅用户直连，主 Agent 无权查看。"
            msgs = (
                await svc.messages.list_for_agent(target.id, limit=recent_n)
                if recent_n > 0
                else []
            )
        agent_md = file_store.read_agent_md(user_id, target.id, is_master=target.is_master)
        memories, mem_total = file_store.list_agent_memories(
            user_id, target.id, is_master=target.is_master
        )
        return json.dumps(
            {
                "agent_id": target.id,
                "name": target.name,
                "is_master": target.is_master,
                "state": hub.get_state(target.id),
                "queued_count": hub.queued_count(target.id),
                "has_unread": target.has_unread,
                "agent_md": agent_md,
                "memory_files": [
                    {"path": m.rel_path, "description": m.description} for m in memories
                ],
                "memory_total": mem_total,
                "recent_messages": [
                    {
                        "id": m.id,
                        "role": m.role,
                        "source": m.source,
                        "status": m.status,
                        "content": m.content[:600],
                        "created_at": m.created_at.isoformat(),
                    }
                    for m in msgs
                ],
            },
            ensure_ascii=False,
            indent=2,
        )

    async def _send_to_agent(args: dict[str, Any]) -> str:
        target_id = str(args.get("agent_id") or "").strip()
        instruction = str(args.get("instruction") or "").strip()
        auto_start = bool(args.get("auto_start", True))
        if not target_id or not instruction:
            return "错误：agent_id 和 instruction 均不能为空。"
        async with session_factory() as session:
            svc = AgentService(session, file_store=file_store, publisher=publisher)
            target = await svc.get_agent_or_404(user_id, target_id)
            if target.is_master:
                return "错误：不能向主 Agent 派发任务。"
            if not file_store.read_agent_config(
                user_id, target.id, is_master=False
            )["master_accessible"]:
                return "错误：该 Agent 已设为仅用户直连，主 Agent 无权派发任务。"
            if not auto_start:
                await svc.messages.create(
                    agent_id=target.id,
                    role="user",
                    content=instruction,
                    source="master",
                    status="completed",
                )
                await svc.agents.touch_activity(target.id, commit=True)
                return json.dumps(
                    {
                        "agent_id": target.id,
                        "name": target.name,
                        "started": False,
                        "queued": 0,
                    },
                    ensure_ascii=False,
                )

        _msg, queued = await enqueue_turn(
            user_id, target.id, instruction, source="master"
        )
        return json.dumps(
            {
                "agent_id": target.id,
                "name": target.name,
                "started": True,
                "queued": queued,
            },
            ensure_ascii=False,
        )

    tools.update(
        {
            "create_agent": FunctionAgentTool(
                name="create_agent",
                description=(
                    "创建一个新的下级 Agent，写入精炼的初始 AGENT.md，"
                    "并可附带 initial_task 让它在后台异步开跑（立即返回，不阻塞）。"
                ),
                parameters={
                    "type": "object",
                    "properties": {
                        "name": {
                            "type": "string",
                            "description": "简短务实的事务名（如「本地向量库调研」「今年报税」，不要硬拼 Agent 后缀）",
                        },
                        "agent_md": {
                            "type": "string",
                            "description": "写入该 Agent AGENT.md 的精炼初始活档案（目标、背景、关键约束、本地路径等）",
                        },
                        "initial_task": {
                            "type": "string",
                            "description": "可选，首个异步后台执行任务指令",
                        },
                        "auto_start": {
                            "type": "boolean",
                            "description": "有 initial_task 时是否立刻后台开跑（默认 true）",
                        },
                    },
                    "required": ["name", "agent_md"],
                },
                handler=_create_agent,
            ),
            "delete_agent": FunctionAgentTool(
                name="delete_agent",
                description="软删除一个非主 Agent（停止其后台运行并将档案目录移入 .trash/，不删业务工作目录产出）。",
                parameters={
                    "type": "object",
                    "properties": {
                        "agent_id": {"type": "string", "description": "要删除的 Agent ID"},
                        "reason": {"type": "string", "description": "可选删除原因说明"},
                    },
                    "required": ["agent_id"],
                },
                handler=_delete_agent,
            ),
            "inspect_agent": FunctionAgentTool(
                name="inspect_agent",
                description="读取任意下级 Agent 的完整 AGENT.md、memory/*.md 目录、运行状态与最近 N 条消息。",
                parameters={
                    "type": "object",
                    "properties": {
                        "agent_id": {"type": "string", "description": "目标 Agent ID"},
                        "recent_messages": {
                            "type": "integer",
                            "description": "附带最近消息条数（默认 8，最大 30）",
                        },
                    },
                    "required": ["agent_id"],
                },
                handler=_inspect_agent,
            ),
            "send_to_agent": FunctionAgentTool(
                name="send_to_agent",
                description="向已有下级 Agent 异步派发新指令或补充上下文（严格 FIFO 排队执行，立即返回不阻塞）。",
                parameters={
                    "type": "object",
                    "properties": {
                        "agent_id": {"type": "string", "description": "目标 Agent ID"},
                        "instruction": {"type": "string", "description": "派发的指令内容"},
                        "auto_start": {
                            "type": "boolean",
                            "description": "是否立刻排队运行（默认 true）",
                        },
                    },
                    "required": ["agent_id", "instruction"],
                },
                handler=_send_to_agent,
            ),
        }
    )
    return tools
