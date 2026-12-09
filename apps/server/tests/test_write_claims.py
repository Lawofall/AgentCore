"""Tests for write occupancy: ledger unit rules vs file tools.

``WriteCoordinator`` still records declare/claim for snapshots. Product writes
do not refuse on a run-lifetime owner — occupancy is the tool call (CAS +
disk serial). Sibling overwrite is allowed; stale whole-file write is refused.
"""

import json
from pathlib import Path

from agentcore.llm.provider.protocol import ToolCall, ToolCallFunction
from agentcore.runtime.engine.tool_exec import execute_tools
from agentcore.runtime.events import EventSink
from agentcore.runtime.loop_controller import DEFAULT_TOOL_FAILURE_DISABLE, LoopController
from agentcore.tools.builtin.file_ops import FileWriteTool
from agentcore.tools.protocol import ToolContext
from agentcore.tools.registry import ToolRegistry
from agentcore.tools.sandbox.subprocess import SubprocessSandbox
from agentcore.workspace.server import ServerWorkspace
from agentcore.workspace.write_claims import WriteCoordinator


def _ctx(
    workspace: Path,
    *,
    run_id: str = "s",
    coordinator: WriteCoordinator | None = None,
    ancestors: frozenset[str] = frozenset(),
) -> ToolContext:
    return ToolContext.create(
        execution_id="e",
        run_id=run_id,
        agent_id="a",
        backend=ServerWorkspace(root=workspace, sandbox=SubprocessSandbox()),
        user_id="u",
        write_coordinator=coordinator,
        write_ancestors=ancestors,
    )


# --- WriteCoordinator unit rules ---


def test_first_claim_granted():
    c = WriteCoordinator()
    assert c.claim("report.md", "a", frozenset()) is None


def test_concurrent_sibling_conflicts():
    c = WriteCoordinator()
    assert c.claim("report.md", "a", frozenset()) is None
    # b has no dependency on a → blocked, told who owns it.
    assert c.claim("report.md", "b", frozenset()) == "a"


def test_same_run_may_rewrite_its_own_file():
    c = WriteCoordinator()
    assert c.claim("report.md", "a", frozenset()) is None
    # A contract retry re-writes the same path under the same run → allowed.
    assert c.claim("report.md", "a", frozenset()) is None


def test_descendant_may_overwrite_ancestor_file():
    c = WriteCoordinator()
    assert c.claim("report.md", "upstream", frozenset()) is None
    # d depends on upstream → consolidating its product is intended, not a clobber.
    assert c.claim("report.md", "d", frozenset({"upstream"})) is None
    # ownership transferred to d: a fresh unrelated sibling now conflicts with d.
    assert c.claim("report.md", "e", frozenset()) == "d"


def test_paths_normalized_to_one_owner():
    c = WriteCoordinator()
    assert c.claim("out/report.md", "a", frozenset()) is None
    # ./out/report.md and out//report.md are the same file → same conflict.
    assert c.claim("./out/report.md", "b", frozenset()) == "a"
    assert c.claim("out//report.md", "b", frozenset()) == "a"


def test_release_frees_a_failed_write():
    c = WriteCoordinator()
    assert c.claim("report.md", "a", frozenset()) is None
    c.release("report.md", "a")
    # a never really wrote it (write failed) → b is free to take the name.
    assert c.claim("report.md", "b", frozenset()) is None


def test_release_only_affects_the_owner():
    c = WriteCoordinator()
    assert c.claim("report.md", "a", frozenset()) is None
    # b doesn't own it; its release is a no-op (can't free a's claim).
    c.release("report.md", "b")
    assert c.claim("report.md", "b", frozenset()) == "a"


# --- FileWriteTool end-to-end ---


async def test_concurrent_sibling_write_is_allowed(tmp_path: Path):
    coordinator = WriteCoordinator()
    a = await FileWriteTool().execute(
        {"file_path": "report.md", "content": "from-A"},
        _ctx(tmp_path, run_id="a", coordinator=coordinator),
    )
    assert a.success is True

    b = await FileWriteTool().execute(
        {"file_path": "report.md", "content": "from-B"},
        _ctx(tmp_path, run_id="b", coordinator=coordinator),
    )
    assert b.success is True
    assert (tmp_path / "report.md").read_text(encoding="utf-8") == "from-B"


async def test_dependency_overwrite_is_allowed(tmp_path: Path):
    coordinator = WriteCoordinator()
    await FileWriteTool().execute(
        {"file_path": "report.md", "content": "draft"},
        _ctx(tmp_path, run_id="up", coordinator=coordinator),
    )
    # downstream depends on "up" → may consolidate (overwrite) its file.
    d = await FileWriteTool().execute(
        {"file_path": "report.md", "content": "final"},
        _ctx(tmp_path, run_id="down", coordinator=coordinator, ancestors=frozenset({"up"})),
    )
    assert d.success is True
    assert (tmp_path / "report.md").read_text(encoding="utf-8") == "final"


async def test_stale_file_write_is_contract_failure(tmp_path: Path):
    """Pre-read 后盘上被改成另一份 → 整篇 write 拒，且不进 run 级熔断。"""
    from agentcore.tools.builtin.file_ops.integrity import stale_overwrite_rejection

    (tmp_path / "report.md").write_text("from-A", encoding="utf-8")
    inner = ServerWorkspace(root=tmp_path, sandbox=SubprocessSandbox())

    class _Flip:
        def __init__(self) -> None:
            self._n = 0

        def __getattr__(self, name: str):
            return getattr(inner, name)

        async def read(self, path: str) -> str:
            self._n += 1
            data = await inner.read(path)
            if self._n >= 2:
                return data + "-changed"
            return data

    ctx = ToolContext.create(
        execution_id="e",
        run_id="b",
        agent_id="a",
        backend=_Flip(),
        user_id="u",
        write_coordinator=WriteCoordinator(),
    )
    w = await FileWriteTool().execute(
        {"file_path": "report.md", "content": "from-B"},
        ctx,
    )
    assert w.success is False
    assert w.contract_failure is True
    assert "不是你刚读到的版本" in (w.error or "")
    assert stale_overwrite_rejection("report.md") in (w.error or "")
    assert (tmp_path / "report.md").read_text(encoding="utf-8") == "from-A"


async def test_stale_write_does_not_trip_run_circuit_breaker(tmp_path: Path):
    """CAS 失败经 execute_tools→LoopController 不计入 run 级熔断。"""
    (tmp_path / "report.md").write_text("from-A", encoding="utf-8")
    inner = ServerWorkspace(root=tmp_path, sandbox=SubprocessSandbox())

    class _Flip:
        def __init__(self) -> None:
            self._n = 0

        def __getattr__(self, name: str):
            return getattr(inner, name)

        async def read(self, path: str) -> str:
            self._n += 1
            data = await inner.read(path)
            if self._n >= 2:
                return data + "-changed"
            return data

    ctx = ToolContext.create(
        execution_id="e",
        run_id="b",
        agent_id="a",
        backend=_Flip(),
        user_id="u",
        write_coordinator=WriteCoordinator(),
    )
    reg = ToolRegistry()
    reg.register(FileWriteTool())
    controller = LoopController(tool_failure_warn=2, tool_failure_disable=3)
    for _ in range(DEFAULT_TOOL_FAILURE_DISABLE + 1):
        ctx.backend._n = 0
        tc = ToolCall(
            id="c",
            function=ToolCallFunction(
                name="write",
                arguments=json.dumps({"file_path": "report.md", "content": "from-B"}),
            ),
        )
        _msgs, _terminal, attempts = await execute_tools(
            [tc],
            reg,
            ctx,
            EventSink(),
            approval_gate=None,
            role="worker",
        )
        assert attempts[0].success is False
        assert attempts[0].contract_failure is True
        controller.record(attempts)

    assert controller.tool_failure_count("write") == 0
    cb = controller.tool_circuit_breaker()
    assert cb.disabled == ()
    assert cb.warned == ()
    assert cb.force_segmented == frozenset()
    assert (tmp_path / "report.md").read_text(encoding="utf-8") == "from-A"


async def test_no_coordinator_means_no_guard(tmp_path: Path):
    # The CEO / tests path: without a coordinator, write is unguarded (two writes
    # to the same path just overwrite, last-writer-wins — the pre-existing behaviour).
    first = await FileWriteTool().execute(
        {"file_path": "report.md", "content": "one"}, _ctx(tmp_path, run_id="a")
    )
    second = await FileWriteTool().execute(
        {"file_path": "report.md", "content": "two"}, _ctx(tmp_path, run_id="b")
    )
    assert first.success is True
    assert second.success is True
    assert (tmp_path / "report.md").read_text(encoding="utf-8") == "two"


# --- C3: edit / declare / transfer ---


async def test_str_replace_allows_other_run(tmp_path: Path):
    from agentcore.tools.builtin.file_ops import StrReplaceTool

    coordinator = WriteCoordinator()
    await FileWriteTool().execute(
        {"file_path": "App.tsx", "content": "from-integration"},
        _ctx(tmp_path, run_id="integration", coordinator=coordinator),
    )
    r = await StrReplaceTool().execute(
        {"file_path": "App.tsx", "old_string": "from-integration", "new_string": "hijack"},
        _ctx(tmp_path, run_id="frontend", coordinator=coordinator),
    )
    assert r.success is True
    assert (tmp_path / "App.tsx").read_text(encoding="utf-8") == "hijack"


def test_declare_does_not_steal_from_ancestor():
    """交接式：下游派发声明同 path 不抢祖先锁；真写时再交接。"""
    c = WriteCoordinator()
    assert c.declare("site/index.html", "skeleton", frozenset()) is None
    assert (
        c.declare("site/index.html", "assemble", frozenset({"skeleton"})) is None
    )
    assert c.owner_of("site/index.html") == "skeleton"
    assert c.claim("site/index.html", "assemble", frozenset({"skeleton"})) is None
    assert c.owner_of("site/index.html") == "assemble"


def test_declare_ancestor_handoff_opt_in():
    c = WriteCoordinator()
    c.declare("a.ts", "lead", frozenset())
    assert (
        c.declare(
            "a.ts",
            "child",
            frozenset({"lead"}),
            allow_ancestor_handoff=True,
        )
        is None
    )
    assert c.owner_of("a.ts") == "child"


def test_declare_and_completed_owner_still_blocks():
    c = WriteCoordinator()
    assert c.declare("site/index.html", "skeleton", frozenset()) is None
    # Completed owner still holds — unrelated sibling cannot declare or claim.
    assert c.declare("site/index.html", "frontend", frozenset()) == "skeleton"
    assert c.claim("site/index.html", "frontend", frozenset()) == "skeleton"


def test_replaces_transfers_ownership():
    c = WriteCoordinator()
    c.declare("App.tsx", "old_fe", frozenset())
    moved = c.transfer_all_from("old_fe", "new_fe")
    assert "App.tsx" in moved
    assert c.owner_of("App.tsx") == "new_fe"
    assert c.claim("App.tsx", "new_fe", frozenset()) is None


def test_force_claim_transfers():
    c = WriteCoordinator()
    c.claim("x.md", "a", frozenset())
    assert c.claim("x.md", "b", frozenset(), force=True) is None
    assert c.owner_of("x.md") == "b"


def test_ownership_snapshot_roundtrip():
    c = WriteCoordinator()
    c.declare("a/b.md", "w1", frozenset())
    c.mark_written("a/b.md")
    payload = c.to_dict()
    assert payload.get("_v") == 3
    restored = WriteCoordinator.from_dict(payload)
    assert restored.owner_of("a/b.md") == "w1"
    assert restored.is_written("a/b.md")
    assert restored.claim("a/b.md", "w2", frozenset()) == "w1"


def test_legacy_flat_snapshot_still_loads():
    restored = WriteCoordinator.from_dict({"a/b.md": "w1"})
    assert restored.owner_of("a/b.md") == "w1"
    assert not restored.is_written("a/b.md")


def test_v2_snapshot_migrates_with_run_desks():
    """v2 bare path → desk×path；优先节点 target，否则 birth，不明用哨兵。"""
    from agentcore.workspace.write_claims import (
        LEGACY_DESK_SENTINEL,
        OWNERSHIP_KEY_SEP,
        WriteCoordinator,
        make_ownership_key,
    )

    v2 = {
        "_v": 2,
        "owners": {"App.tsx": "fe_a", "other.md": "fe_b"},
        "written": ["App.tsx"],
    }
    migrated = WriteCoordinator.from_dict(
        v2,
        birth_desk_id="birth-desk",
        run_target_folder_ids={"fe_a": "desk-a", "fe_b": None},
    )
    assert migrated.owner_of("App.tsx", desk_id="desk-a") == "fe_a"
    assert migrated.owner_of("other.md", desk_id="birth-desk") == "fe_b"
    # Cross-desk same path does not collide after migrate.
    assert migrated.claim("App.tsx", "fe_x", frozenset(), desk_id="desk-b") is None
    assert migrated.owner_of("App.tsx", desk_id="desk-a") == "fe_a"

    unknown = WriteCoordinator.from_dict({"_v": 2, "owners": {"x.md": "w1"}})
    key = make_ownership_key(LEGACY_DESK_SENTINEL, "x.md")
    assert OWNERSHIP_KEY_SEP in key
    assert unknown.owner_of("x.md") == "w1"
    assert unknown.claim("x.md", "w2", frozenset(), desk_id="other-desk") is None


def test_cross_desk_claim_and_declare_independent():
    c = WriteCoordinator()
    assert c.declare("App.tsx", "a", frozenset(), desk_id="desk-1") is None
    assert c.declare("App.tsx", "b", frozenset(), desk_id="desk-2") is None
    assert c.claim("App.tsx", "a", frozenset(), desk_id="desk-1") is None
    assert c.claim("App.tsx", "b", frozenset(), desk_id="desk-2") is None
    assert c.claim("App.tsx", "c", frozenset(), desk_id="desk-1") == "a"


def test_conflict_message_distinguishes_declared_vs_written():
    from agentcore.workspace.write_claims import ownership_conflict_message

    declared = ownership_conflict_message(
        "src/x.ts",
        "backend-fix",
        ownership_kind="declared",
        owner_status="running",
    )
    assert "仅派发占位" in declared
    assert "不是上一 run 残留锁" in declared
    assert "进行中" in declared
    assert "replan 的 tell" in declared
    assert "transfer_ownership" not in declared

    written = ownership_conflict_message(
        "src/x.ts",
        "backend-fix",
        owner_role="后端补齐",
        ownership_kind="written",
        owner_status="completed",
    )
    assert "已成功写入" in written
    assert "已完成" in written
    assert "后端补齐" in written
    assert "auto-replaces" in written or "同座位" in written
    assert "移交写权" in written
    assert "不要 escalate" in written
    assert "transfer_ownership" not in written


def test_claim_denial_feeds_ownership_hints_without_error_verbatim():
    """Paraphrased escalate questions still get ownership_paths from claim denials."""
    from agentcore.workspace.write_claims import (
        ownership_escalation_hints,
        parse_ownership_conflict_paths,
    )

    c = WriteCoordinator()
    assert c.claim("src/ui/ReasoningGraph.tsx", "del_old", frozenset()) is None
    assert c.claim("src/game/GameScene.ts", "del_old", frozenset()) is None
    assert c.claim("src/ui/ReasoningGraph.tsx", "del_new", frozenset()) == "del_old"
    assert c.claim("src/game/GameScene.ts", "del_new", frozenset()) == "del_old"
    assert c.denied_paths_for("del_new") == [
        "src/ui/ReasoningGraph.tsx",
        "src/game/GameScene.ts",
    ]

    paraphrased = (
        "子任务续跑时产出路径被上一 run 占位锁占用："
        "src/ui/ReasoningGraph.tsx、src/game/GameScene.ts 均报已归队友负责"
    )
    assert parse_ownership_conflict_paths(paraphrased) == []

    hints = ownership_escalation_hints(
        escalator_run_id="del_new",
        question=paraphrased,
        write_coordinator=c,
    )
    assert hints == {}

    c.transfer("src/ui/ReasoningGraph.tsx", "del_new")
    c.transfer("src/game/GameScene.ts", "del_new")
    after = ownership_escalation_hints(
        escalator_run_id="del_new",
        question=paraphrased,
        write_coordinator=c,
    )
    assert after == {}


def test_ownership_hints_still_parse_verbatim_conflict_error():
    from agentcore.workspace.write_claims import ownership_escalation_hints

    c = WriteCoordinator()
    assert c.claim("site/index.html", "owner", frozenset()) is None
    question = "写入冲突：`site/index.html` 已归队友负责（仅派发占位）"
    hints = ownership_escalation_hints(
        escalator_run_id="other",
        question=question,
        write_coordinator=c,
    )
    assert hints == {}


def test_nested_child_may_claim_parent_declared_path():
    c = WriteCoordinator()
    assert c.declare("src/storage/db.ts", "backend-fix", frozenset()) is None
    # Child write_ancestors includes nested parent → claim succeeds and transfers.
    assert (
        c.claim("src/storage/db.ts", "storage", frozenset({"backend-fix"})) is None
    )
    assert c.owner_of("src/storage/db.ts") == "storage"
    # Unrelated peer still blocked by the new owner.
    assert c.claim("src/storage/db.ts", "other", frozenset()) == "storage"


def test_nested_siblings_still_mutex_under_shared_parent():
    c = WriteCoordinator()
    c.declare("src/tools/base-tool.ts", "backend-fix", frozenset())
    assert (
        c.claim("src/tools/base-tool.ts", "tools_a", frozenset({"backend-fix"}))
        is None
    )
    # Sibling only has parent in ancestors, not tools_a → conflict.
    assert (
        c.claim("src/tools/base-tool.ts", "tools_b", frozenset({"backend-fix"}))
        == "tools_a"
    )


def test_conflict_message_unknown_and_ended_ban_user_transfer():
    from agentcore.workspace.write_claims import ownership_conflict_message

    ended = ownership_conflict_message(
        "docs/x.md",
        "author",
        ownership_kind="written",
        owner_status="ended",
    )
    assert "已结束" in ended
    assert "不要 escalate" in ended
    assert "用户卡可点" not in ended
    assert "transfer_ownership" not in ended

    unknown = ownership_conflict_message(
        "docs/x.md",
        "author",
        owner_status="unknown",
    )
    assert "未知" in unknown
    assert "不要 escalate" in unknown
    assert "用户卡可点" not in unknown
    assert "transfer_ownership" not in unknown
    # A live owner is handed off through replan tell, not a user transfer card.
    running = ownership_conflict_message(
        "docs/x.md",
        "author",
        owner_status="running",
    )
    assert "replan 的 tell" in running
    assert "用户卡可点" not in running
    assert "transfer_ownership" not in running
