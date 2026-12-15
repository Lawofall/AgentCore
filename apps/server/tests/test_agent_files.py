"""Unit tests for file-native Agent memory store and PathLockManager."""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from agentcore.agents.files import (
    AgentFileStore,
    PathLockManager,
    find_git_root,
    parse_markdown_description,
)


def test_parse_markdown_description_frontmatter_and_fallback() -> None:
    md_fm = "---\ndescription: 涉及本地向量库选型时读\n---\n# 标题\n正文"
    assert parse_markdown_description(md_fm) == "涉及本地向量库选型时读"

    md_quoted = '---\ndescription: "quoted desc"\n---\nbody'
    assert parse_markdown_description(md_quoted) == "quoted desc"

    md_no_fm = "\n# 2026 报税清单\n一些内容"
    assert parse_markdown_description(md_no_fm) == "2026 报税清单"


def test_agent_file_store_lifecycle_and_indexing(tmp_path: Path) -> None:
    store = AgentFileStore(base_dir=tmp_path)
    uid = "user-123"
    aid = "agent-abc"

    # Shared memory
    assert store.read_shared_md(uid) == ""
    store.write_shared_md(uid, "Always respond in Chinese.")
    assert store.read_shared_md(uid) == "Always respond in Chinese."

    # Master vs regular agent layouts
    store.ensure_agent_layout(uid, "master-id", name="主 Agent", is_master=True)
    assert store.agent_dir(uid, "master-id", is_master=True).name == "master"

    store.ensure_agent_layout(uid, aid, name="今年报税", initial_md="# 今年报税\n\n目标：整理抵扣")
    assert "整理抵扣" in store.read_agent_md(uid, aid)
    assert store.read_agent_md_preview(uid, aid, max_chars=8).endswith("…[已截断]")

    # On-demand memories
    store.write_agent_file(
        uid,
        aid,
        "memory/deductions.md",
        "---\ndescription: 专项附加扣除明细\n---\n房租 18000",
    )
    memories, total_mem = store.list_agent_memories(uid, aid)
    assert total_mem == 1
    assert memories[0].rel_path == "memory/deductions.md"
    assert memories[0].description == "专项附加扣除明细"
    assert "房租 18000" in store.read_agent_file(uid, aid, "memory/deductions.md")

    # Path traversal rejected
    with pytest.raises(ValueError):
        store.read_agent_file(uid, aid, "../master/AGENT.md")
    with pytest.raises(ValueError):
        store.write_agent_file(uid, aid, "outside.md", "nope")

    # Soft delete moves to .trash/
    trashed = store.trash_agent_dir(uid, aid)
    assert trashed is not None
    assert trashed.exists()
    assert not store.agent_dir(uid, aid).exists()
    assert (trashed / "AGENT.md").is_file()


@pytest.mark.asyncio
async def test_path_lock_manager_serializes_same_path_and_git_repo(tmp_path: Path) -> None:
    mgr = PathLockManager()
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    f1 = repo / "a.txt"
    f2 = repo / "sub" / "b.txt"
    f2.parent.mkdir(parents=True)
    assert find_git_root(f2) == repo.resolve()

    order: list[str] = []

    async def worker(label: str, path: Path) -> None:
        async with mgr.lock_git_repo(path):
            order.append(f"{label}-enter")
            await asyncio.sleep(0.02)
            order.append(f"{label}-exit")

    await asyncio.gather(worker("w1", f1), worker("w2", f2))
    assert order in (
        ["w1-enter", "w1-exit", "w2-enter", "w2-exit"],
        ["w2-enter", "w2-exit", "w1-enter", "w1-exit"],
    )


def test_agent_config_sparse_persistence_and_workspace_resolution(tmp_path: Path) -> None:
    store = AgentFileStore(base_dir=tmp_path)
    uid = "user-cfg"
    aid = "agent-cfg"
    custom_ws = tmp_path / "project-alpha"

    # Default state: no config.json on disk
    default_cfg = store.read_agent_config(uid, aid)
    assert default_cfg["disabled_tools"] == []
    assert default_cfg["mcp_mode"] == "inherit"
    assert default_cfg["inject_shared_memory"] is True
    assert default_cfg["allow_cross_agent_read"] is True
    assert default_cfg["master_accessible"] is True
    assert store.has_custom_agent_config(uid, aid) is False

    # Write custom overrides
    saved = store.write_agent_config(
        uid,
        aid,
        {
            "workspace_dir": str(custom_ws),
            "disabled_tools": ["run", "files", "unknown_ignored"],
            "mcp_mode": "selected",
            "mcp_server_ids": ["srv-1"],
            "inject_shared_memory": False,
            "allow_cross_agent_read": False,
            "master_accessible": False,
            "max_steps": 40,
        },
    )
    assert saved["disabled_tools"] == ["files", "run"]
    assert saved["mcp_server_ids"] == ["srv-1"]
    assert saved["max_steps"] == 40
    assert store.has_custom_agent_config(uid, aid) is True
    assert store.agent_config_path(uid, aid).is_file()
    assert store.resolve_agent_workspace_dir(uid, aid) == custom_ws.resolve()

    # Master cannot lose cross-agent read or master_accessible
    master_saved = store.write_agent_config(
        uid,
        "master-id",
        {"allow_cross_agent_read": False, "master_accessible": False, "max_steps": 30},
        is_master=True,
    )
    assert master_saved["allow_cross_agent_read"] is True
    assert master_saved["master_accessible"] is True
    assert master_saved["max_steps"] == 30

    # Resetting all fields to defaults removes config.json
    store.write_agent_config(uid, aid, {})
    assert store.has_custom_agent_config(uid, aid) is False
    assert not store.agent_config_path(uid, aid).exists()
