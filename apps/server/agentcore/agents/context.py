"""Zero-cache 3-tier file-native context assembly for Master and regular Agents.

Prompt structure (prefix-cache friendly):
  Steady prefix (shared across ALL Agents & turns):
    1. Base instructions (workspace, SHARED.md confirmation rule, hot-vs-cold rule)
    2. <shared_memory>  (SHARED.md full text)
  Volatile tail (per-Agent):
    - Master Agent: routing policy + master/AGENT.md + master/memory/ index + tiered <agent_roster>
    - Regular Agent: own AGENT.md + own memory/ index + default-scope cross-read hint
"""

from __future__ import annotations

import base64
from collections.abc import Iterable, Mapping, Sequence
from datetime import UTC, datetime
import mimetypes
import os
from pathlib import Path
import platform
import shutil

from agentcore.agents.files import (
    MAX_INDEXED_MEMORIES,
    ROSTER_PREVIEW_CHARS,
    AgentFileStore,
    IndexedDoc,
    default_workspace_dir,
)
from agentcore.db.models import Agent, AgentMessage
from agentcore.llm.provider.protocol import LLMMessage, build_multimodal_user_content
from agentcore.agents.envelope_switches import (
    GIT as PROJ_GIT,
    INTERPRETERS as PROJ_INTERPRETERS,
    RUNTIME_DATE as PROJ_RUNTIME_DATE,
    SYSTEM as PROJ_SYSTEM,
)

MASTER_HISTORY_WINDOW = 20
AGENT_HISTORY_WINDOW = 40
ROSTER_DETAIL_TOP_N = 20

_WEEKDAYS_ZH = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")
_CACHED_INTERPRETERS_LINE: str | None = None


def _detect_shell_summary() -> str:
    sys_name = platform.system()
    if sys_name == "Windows":
        shell = "PowerShell / cmd"
    else:
        shell_env = os.environ.get("SHELL") or "/bin/sh"
        shell = Path(shell_env).name
    return f"{sys_name} ({platform.machine() or 'unknown'}) · 默认 Shell: {shell}"


def _detect_interpreters_summary() -> str:
    global _CACHED_INTERPRETERS_LINE
    if _CACHED_INTERPRETERS_LINE is not None:
        return _CACHED_INTERPRETERS_LINE
    found: list[str] = []
    for tool in ("python", "python3", "uv", "node", "pnpm", "npm", "git", "rg"):
        if shutil.which(tool):
            if tool == "python3" and "python" in found:
                continue
            found.append(tool)
    _CACHED_INTERPRETERS_LINE = ", ".join(found) if found else "未检测到常用解释器"
    return _CACHED_INTERPRETERS_LINE


def _detect_workspace_git_branch(workspace_dir: str) -> str | None:
    git_dir = Path(workspace_dir) / ".git"
    if not git_dir.exists():
        return None
    head_file = git_dir / "HEAD" if git_dir.is_dir() else None
    if head_file is None or not head_file.is_file():
        return "已初始化 Git 仓库"
    try:
        raw = head_file.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return "已初始化 Git 仓库"
    if raw.startswith("ref: refs/heads/"):
        return f"分支 {raw.removeprefix('ref: refs/heads/').strip()}"
    return f"HEAD {raw[:8]}"


def render_runtime_env(
    workspace_dir: str,
    *,
    omitted_projections: Iterable[str] = (),
    now: datetime | None = None,
) -> str:
    """Render the 4-item ``<runtime_env>`` envelope respecting toolbox switches."""
    omitted = set(omitted_projections)
    lines: list[str] = []
    if PROJ_RUNTIME_DATE not in omitted:
        local_now = (now or datetime.now().astimezone()).astimezone()
        tz_name = local_now.tzname() or "Local"
        weekday = _WEEKDAYS_ZH[local_now.weekday()]
        lines.append(
            f"- 当前日期：{local_now.strftime('%Y-%m-%d')} {weekday}（时区 {tz_name}）"
        )
    if PROJ_SYSTEM not in omitted:
        lines.append(f"- 运行环境：{_detect_shell_summary()}")
    if PROJ_INTERPRETERS not in omitted:
        lines.append(f"- 本机工具链：{_detect_interpreters_summary()}")
    if PROJ_GIT not in omitted:
        branch = _detect_workspace_git_branch(workspace_dir)
        if branch:
            lines.append(f"- 全局工作目录 Git：{branch}")
    if not lines:
        return ""
    return "<runtime_env>\n" + "\n".join(lines) + "\n</runtime_env>"


def _relative_time(dt: datetime | None, *, now: datetime | None = None) -> str:
    if dt is None:
        return "未知"
    ref = now or datetime.now(UTC)
    target = dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    delta = max(0, int((ref - target).total_seconds()))
    if delta < 60:
        return "刚刚"
    if delta < 3600:
        return f"{delta // 60}分钟前"
    if delta < 86400:
        return f"{delta // 3600}小时前"
    return f"{delta // 86400}天前"


def _render_indexed_block(
    tag: str,
    intro: str,
    docs: Sequence[IndexedDoc],
    total: int,
    *,
    root_hint: str = "",
) -> str:
    if not docs:
        return ""
    lines = [f"<{tag}>", intro]
    for doc in docs:
        desc = doc.description or doc.name
        path_display = f"{root_hint}/{doc.rel_path}" if root_hint else doc.rel_path
        lines.append(f"- {path_display}：{desc}")
    if total > len(docs):
        lines.append(
            f"（共 {total} 篇，仅显示最近更新的前 {len(docs)} 篇；如需整理可合并清理过时文件）"
        )
    lines.append(f"</{tag}>")
    return "\n".join(lines)


def _render_base_prompt(
    user_root: str,
    workspace_root: str,
    *,
    inject_shared_memory: bool = True,
    custom_workspace: bool = False,
) -> str:
    ws_desc = (
        f"- 专属工作目录：{workspace_root}（已为当前 Agent 绑定的工作目录）。\n"
        if custom_workspace
        else f"- 全局默认工作目录：{workspace_root}（所有 Agent 共用；如需独立项目目录，自行在其中创建子目录并把路径记入你的 AGENT.md）。\n"
    )
    shared_line = (
        f"- 共享记忆文件 {user_root}/SHARED.md 对所有开启共享记忆的 Agent 每回合生效。如需修改 SHARED.md，"
        "必须先向用户说明具体要新增或修改的内容并征得同意（直接回复询问或使用 ask_user），获得用户明确确认后再写入。\n"
        if inject_shared_memory
        else ""
    )
    priority_chain = (
        "SHARED.md > AGENT.md > memory/*.md" if inject_shared_memory else "AGENT.md > memory/*.md"
    )
    return (
        "你是 AgentCore 本地 AI 工作台中的自治 Agent。\n"
        f"{ws_desc}"
        f"- 用户知识与档案根目录：{user_root}。\n"
        f"{shared_line}"
        f"- 记忆与历史裁决原则：现行结论一律优先信本地 Markdown 档案（{priority_chain}）；"
        "仅当档案未记录或需核对早期精确原话/报错片段时调用 search_messages 查历史消息；若历史讨论与现行档案冲突，以现行档案为准。\n"
        "- 维护习惯：每当完成阶段性产出、做出关键决策、新建工作目录或任务状态变化时，及时用文件工具更新你自己的 AGENT.md"
        "（保持 300–500 字精炼门面）；大段调研、决策细节或长资料拆写到自己的 memory/<主题>.md"
        "（顶部写 `---\\ndescription: 何时查阅这篇\\n---`），避免把 AGENT.md 写得过长。"
    )


def _render_master_policy(agents_root: str) -> str:
    return (
        "<master_role>\n"
        "你是用户的「主 Agent（全能管家）」，是唯一的总入口与全局调度者。\n"
        "1. 偏积极分流：只要用户提出一件事、一个独立调研/写作/代码/规划任务、或可能持续跟进的主题，"
        "先扫一眼 <agent_roster>——若属已有 Agent 的事务，优先调用 send_to_agent 派发；"
        "否则果断调用 create_agent 创建新 Agent 并写入精炼初始 AGENT.md 与 initial_task 让它在后台立刻开跑。\n"
        "2. 一句话包含多件独立事务时，可在同一回合并行多次调用 create_agent / send_to_agent。\n"
        "3. 当场直答（不建 Agent）：纯一次性随口问答、闲聊、或跨 Agent 全局进度汇总提问。\n"
        "4. 克制删除：仅在用户明确要求删/清理、执行合并整理需移除旧源 Agent、或用户要求清理已完成无用 Agent 时调用 delete_agent；"
        "绝不自动删除刚跑完且用户尚未读过的 Agent。\n"
        "5. 合并与拆分：不依赖专用合并/拆分工具，直接组合 inspect_agent + send_to_agent/create_agent + delete_agent 完成。\n"
        "6. 务实命名：Agent 是负责持续事务的独立上下文实体，不是角色扮演专家；名称直接取简短事务名（如「本地向量库调研」「今年报税」），不要硬拼「Agent」后缀。\n"
        "7. 派活收口：create_agent / send_to_agent 立即异步返回，简短告知用户已启动并在左侧列表查看即可，无需复述冗长过程。\n"
        f"8. 向下可读：你可通过 inspect_agent 查看任意下级详情与近期消息，也可直接只读查阅 {agents_root}/ 下任意下级的记忆文件。\n"
        "</master_role>"
    )


def _render_subordinate_scope(
    my_dir: str, agents_root: str, *, allow_cross_agent_read: bool = True
) -> str:
    if not allow_cross_agent_read:
        return (
            "<agent_scope>\n"
            f"你的工作范围严格限定在自己的档案目录（{my_dir}/AGENT.md 与 {my_dir}/memory/）以及当前工作目录。\n"
            "跨 Agent 档案与消息查阅已关闭，请专注独立完成当前事务。\n"
            "</agent_scope>"
        )
    return (
        "<agent_scope>\n"
        f"你的默认工作范围是自己的档案目录（{my_dir}/AGENT.md 与 {my_dir}/memory/）以及当前工作目录。\n"
        f"日常专注推进当前事务；如任务确实需要参考其他 Agent 的资料或结论，可按需只读搜索查阅 {agents_root}/ 下的其他档案，但不要修改其他 Agent 的档案。\n"
        "</agent_scope>"
    )


def _render_agent_roster(
    *,
    user_id: str,
    agents: Sequence[Agent],
    live_states: Mapping[str, str],
    file_store: AgentFileStore,
    now: datetime | None = None,
) -> str:
    if not agents:
        return "<agent_roster>\n当前还没有其他活跃 Agent。\n</agent_roster>"

    lines = ["<agent_roster>"]
    for idx, ag in enumerate(agents):
        state = live_states.get(ag.id, "idle")
        unread_tag = " [未读]" if ag.has_unread else ""
        rel = _relative_time(ag.updated_at, now=now)
        if idx < ROSTER_DETAIL_TOP_N:
            preview = file_store.read_agent_md_preview(
                user_id, ag.id, is_master=False, max_chars=ROSTER_PREVIEW_CHARS
            )
            flat_preview = " ".join(preview.splitlines()).strip() or "（暂无摘要）"
            lines.append(
                f"- [{ag.id}] {ag.name} | 状态:{state}{unread_tag} | 更新:{rel} | 档案:{flat_preview}"
            )
        else:
            lines.append(f"- [{ag.id}] {ag.name} | 状态:{state}{unread_tag} | 更新:{rel}")
    lines.append("</agent_roster>")
    return "\n".join(lines)


def build_agent_system_prompt(
    *,
    user_id: str,
    agent: Agent,
    file_store: AgentFileStore,
    roster_agents: Sequence[Agent] = (),
    live_states: Mapping[str, str] | None = None,
    workspace_dir: str | None = None,
    omitted_projections: Iterable[str] = (),
    agent_config: Mapping[str, Any] | None = None,
    now: datetime | None = None,
) -> str:
    """Assemble the full system prompt directly from disk (zero cache)."""
    file_store.ensure_agent_layout(
        user_id, agent.id, name=agent.name, is_master=agent.is_master
    )
    cfg = (
        dict(agent_config)
        if agent_config is not None
        else file_store.read_agent_config(user_id, agent.id, is_master=agent.is_master)
    )
    inject_shared = bool(cfg.get("inject_shared_memory", True))
    allow_cross = True if agent.is_master else bool(cfg.get("allow_cross_agent_read", True))
    custom_ws = bool(cfg.get("workspace_dir"))

    user_root = file_store.user_root(user_id).as_posix()
    agents_root = file_store.agents_root(user_id).as_posix()
    my_dir = file_store.agent_dir(user_id, agent.id, is_master=agent.is_master).as_posix()
    ws_root = (workspace_dir or default_workspace_dir().as_posix()).replace("\\", "/")

    # --- Steady prefix (L1) ---
    sections: list[str] = [
        _render_base_prompt(
            user_root,
            ws_root,
            inject_shared_memory=inject_shared,
            custom_workspace=custom_ws,
        )
    ]

    if inject_shared:
        shared_md = file_store.read_shared_md(user_id).strip()
        if shared_md:
            sections.append(f"<shared_memory>\n{shared_md}\n</shared_memory>")

    # --- Volatile tail (L2 + L3 + Master roster) ---
    if agent.is_master:
        sections.append(_render_master_policy(agents_root))
    else:
        sections.append(
            _render_subordinate_scope(
                my_dir, agents_root, allow_cross_agent_read=allow_cross
            )
        )

    agent_md = file_store.read_agent_md(user_id, agent.id, is_master=agent.is_master).strip()
    sections.append(
        f"<agent_profile path=\"{my_dir}/AGENT.md\">\n"
        f"{agent_md or f'# {agent.name}'}\n"
        "</agent_profile>"
    )

    memories, mem_total = file_store.list_agent_memories(
        user_id, agent.id, is_master=agent.is_master, max_items=MAX_INDEXED_MEMORIES
    )
    mem_block = _render_indexed_block(
        "on_demand_memory",
        "以下记忆文件按需用文件读取工具查阅，未读目录 ≠ 已掌握内容：",
        memories,
        mem_total,
        root_hint=my_dir,
    )
    if mem_block:
        sections.append(mem_block)

    if agent.is_master:
        sections.append(
            _render_agent_roster(
                user_id=user_id,
                agents=roster_agents,
                live_states=live_states or {},
                file_store=file_store,
                now=now,
            )
        )

    runtime_env = render_runtime_env(
        ws_root, omitted_projections=omitted_projections, now=now
    )
    if runtime_env:
        sections.append(runtime_env)

    return "\n\n".join(sections)


_IMAGE_EXTS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".gif"})
_MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MiB


def _attachment_to_image_part(att: dict) -> dict | None:
    raw_path = att.get("path")
    if not isinstance(raw_path, str) or not raw_path.strip():
        return None
    mime = str(att.get("mime_type") or "").strip().lower()
    p = Path(raw_path)
    if not mime.startswith("image/"):
        if p.suffix.lower() not in _IMAGE_EXTS:
            return None
        guessed, _ = mimetypes.guess_type(p.name)
        mime = guessed or "image/png"
    if not p.is_file():
        return None
    try:
        raw = p.read_bytes()
    except OSError:
        return None
    if not raw or len(raw) > _MAX_INLINE_IMAGE_BYTES:
        return None
    b64 = base64.b64encode(raw).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}}


def history_messages_to_llm(messages: Sequence[AgentMessage]) -> list[LLMMessage]:
    """Convert persisted ``agent_messages`` sliding window into ``LLMMessage`` list."""
    out: list[LLMMessage] = []
    for msg in messages:
        if msg.role not in ("user", "assistant"):
            continue
        text = (msg.content or "").strip()
        if msg.role == "user":
            attachments = msg.attachments or []
            image_parts: list[dict] = []
            att_lines: list[str] = []
            for a in attachments:
                if not isinstance(a, dict) or not a.get("path"):
                    continue
                img_part = _attachment_to_image_part(a)
                if img_part is not None:
                    image_parts.append(img_part)
                att_lines.append(f"[附件: {a.get('name') or a.get('path')} -> {a.get('path')}]")
            if att_lines:
                text = f"{text}\n" + "\n".join(att_lines) if text else "\n".join(att_lines)
            if msg.source == "master":
                text = f"[来自主 Agent 的任务]\n{text}" if text else "[来自主 Agent 的任务]"
            if image_parts:
                out.append(
                    LLMMessage(
                        role="user",
                        content=build_multimodal_user_content(text, image_parts),
                    )
                )
            elif text:
                out.append(LLMMessage(role="user", content=text))
        else:
            # Skip empty in-flight placeholders
            if not text:
                continue
            out.append(LLMMessage(role="assistant", content=text))
    return out
