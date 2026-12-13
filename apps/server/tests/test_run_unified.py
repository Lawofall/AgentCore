"""Unified ``run`` face — classify human commands, no old-name aliases."""

from __future__ import annotations

from dataclasses import replace
from typing import Any
from unittest.mock import MagicMock

from agentcore.tools.builtin import build_builtin_registry
from agentcore.tools.builtin.command_shape import (
    classify_command_shape,
    is_pnpm_filter_verify_argv,
)
from agentcore.tools.builtin.run import (
    RunTool,
    run_description,
    run_op_timeout_seconds,
)
from agentcore.tools.builtin.test_parsers import parse_vitest_output
from agentcore.tools.protocol import ToolContext, ToolResult
from agentcore.tools.sandbox.protocol import ExecutionRequest, ExecutionResult


def _is_verify_command(command: str) -> bool:
    return classify_command_shape({"command": command}).shape == "verify"


def _wants_background(arguments: dict[str, Any]) -> bool:
    return classify_command_shape(arguments).shape == "background"


def test_registry_exposes_run_not_old_names():
    names = {schema.name for schema in build_builtin_registry().list_all()}
    assert "run" in names
    assert "code_execute" not in names
    assert "test_run" not in names
    assert "terminal" not in names


def test_schema_is_one_command_face():
    schema = RunTool().schema
    assert schema.name == "run"
    props = schema.parameters["properties"]
    assert "command" in props
    assert "background" in props
    assert "action" in props
    assert "name" not in props
    assert "code" not in props
    assert "check" not in props
    assert "subcommand" not in props
    assert "tail_lines" not in props


def test_classify_verify_and_long_running():
    assert _is_verify_command("pnpm --filter @whiteboard/core test")
    assert _is_verify_command("pnpm typecheck")
    assert _is_verify_command("pnpm test")
    assert _is_verify_command("pnpm add vitest 2>&1 | tail -20")
    assert _is_verify_command("pnpm test | grep FAIL")
    assert _is_verify_command("cd sub && pnpm test")
    assert _is_verify_command("CI=1 pnpm test")
    assert _is_verify_command("pnpm test && echo hi")
    assert _is_verify_command("pnpm rebuild esbuild; pnpm typecheck")
    assert not _is_verify_command("python -c 'print(1)'")
    assert not _is_verify_command("echo hi")
    assert _wants_background({"background": True, "command": "echo hi"})
    assert _wants_background({"command": "pnpm dev"})
    assert not _wants_background({"command": "pnpm test"})
    assert not _wants_background({"command": "cd sub && pnpm test"})


def test_pnpm_filter_is_allowed_verify():
    assert is_pnpm_filter_verify_argv(
        ["pnpm", "--filter", "@whiteboard/core", "test"]
    )
    assert is_pnpm_filter_verify_argv(
        ["pnpm", "--filter", "@whiteboard/core", "typecheck"]
    )
    assert not is_pnpm_filter_verify_argv(["pnpm", "--filter", "x", "dev"])


def test_vitest_parser_keeps_assertion_and_strips_ansi():
    raw = (
        "\x1b[22mFAIL\x1b[2m src/scene/Scene.test.ts > "
        "\x1b[22madd：自动分配 id\n"
        "AssertionError: expected '1' to be '2'\n"
        "Expected: '2'\n"
        "Received: '1'\n"
        "Tests 0 passed | 1 failed\n"
    )
    parsed = parse_vitest_output(raw, "")
    assert parsed.failed == 1
    assert "自动分配" in parsed.failures[0].test_name
    assert "\x1b" not in parsed.failures[0].test_name
    assert parsed.failures[0].message
    assert parsed.failures[0].snippet


def test_run_description_does_not_role_split_ceo():
    desc = run_description()
    assert "CEO 只启停" not in desc
    assert "验收与短命令由队员" not in desc
    assert "ceo_run_scope" not in desc
    assert "命令" in desc
    assert "HOW→consult(run)" not in desc


class _FakeShortBackend:
    location = "server"

    def __init__(self) -> None:
        self.last_code: str | None = None
        self.requests: list[ExecutionRequest] = []

    async def execute(self, request: ExecutionRequest) -> ExecutionResult:
        self.requests.append(request)
        self.last_code = request.code
        return ExecutionResult(
            success=True, stdout="1\n", stderr="", exit_code=0, duration_ms=1
        )


class _FakeVerifyBackend:
    location = "server"

    def __init__(self) -> None:
        self.requests: list[ExecutionRequest] = []

    async def read(self, path: str) -> bytes:
        raise FileNotFoundError(path)

    async def execute(self, request: ExecutionRequest) -> ExecutionResult:
        self.requests.append(request)
        return ExecutionResult(
            success=True, stdout="", stderr="", exit_code=0, duration_ms=1
        )

    async def index_files(self, *, cap: int = 50, order: str = "recent"):
        return [], 0


async def test_run_mixed_verify_chain_uses_verify_budget(monkeypatch):
    from agentcore.runtime.context.workspace_profile import WorkspaceProfile
    from agentcore.tools.sandbox.exec_env import EXEC_DISASTER_TIMEOUT_S

    backend = _FakeVerifyBackend()

    async def _fake_profile(_backend):
        return WorkspaceProfile(
            languages=[], frameworks=[], package_managers=[], test_commands=[]
        )

    monkeypatch.setattr(
        "agentcore.tools.builtin.run_verify.detect_workspace_profile",
        _fake_profile,
    )
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=backend,  # type: ignore[arg-type]
        user_id="u",
    )
    result = await RunTool().execute(
        {"command": "pnpm rebuild esbuild; pnpm typecheck"},
        ctx,
    )
    assert result.success is True
    assert (result.metadata or {}).get("code") != "project_verify_redirect"
    assert len(backend.requests) == 1
    assert backend.requests[0].timeout_seconds == EXEC_DISASTER_TIMEOUT_S


async def test_ceo_short_command_runs_like_worker():
    backend = _FakeShortBackend()
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="ceo",
        backend=backend,  # type: ignore[arg-type]
        user_id="u",
    )
    assert ctx.write_coordinator is None
    assert ctx.escalation is None
    result = await RunTool().execute({"command": "echo 1"}, ctx)
    assert result.success is True
    assert "1" in (result.output or "")
    assert (result.metadata or {}).get("code") != "ceo_run_scope"
    from agentcore.tools.sandbox.exec_env import EXEC_DISASTER_TIMEOUT_S

    assert backend.requests[0].timeout_seconds == EXEC_DISASTER_TIMEOUT_S
    assert backend.requests[0].idle_timeout_seconds is None


async def test_unshaped_generate_script_uses_disaster_wall():
    """``python generate.py`` is not verify-shaped; it still gets the same clock."""
    from agentcore.tools.sandbox.exec_env import EXEC_DISASTER_TIMEOUT_S

    backend = _FakeShortBackend()
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=backend,  # type: ignore[arg-type]
        user_id="u",
    )
    command = "python generate.py"
    assert not _is_verify_command(command)
    result = await RunTool().execute({"command": command}, ctx)
    assert result.success is True
    assert backend.requests[0].timeout_seconds == EXEC_DISASTER_TIMEOUT_S
    assert backend.requests[0].idle_timeout_seconds is None


async def test_execute_read_ignores_leftover_tail_lines(monkeypatch):
    captured: dict[str, object] = {}

    async def _fake_pm(arguments: dict[str, Any], context: ToolContext) -> ToolResult:
        del context
        captured["arguments"] = arguments
        return ToolResult(tool_call_id="", success=True, output="ok", duration_ms=0)

    monkeypatch.setattr("agentcore.tools.builtin.run.process_manage", _fake_pm)
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=_FakeShortBackend(),  # type: ignore[arg-type]
        user_id="u",
    )
    result = await RunTool().execute(
        {"action": "read", "process_id": "p1", "tail_lines": 40},
        ctx,
    )
    assert result.success is True
    args = captured["arguments"]
    assert isinstance(args, dict)
    assert args["subcommand"] == "read"
    assert args["process_id"] == "p1"
    assert "tail_lines" not in args


async def test_foreground_wait_timeout_is_ignored():
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=_FakeShortBackend(),  # type: ignore[arg-type]
        user_id="u",
    )
    ctx = replace(ctx, write_coordinator=MagicMock())
    result = await RunTool().execute(
        {"command": "echo 1", "wait_timeout_seconds": 30},
        ctx,
    )
    assert result.success is True
    assert "1" in (result.output or "")


async def test_short_command_with_from_line_stays_shell():
    backend = _FakeShortBackend()
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=backend,  # type: ignore[arg-type]
        user_id="u",
    )
    command = "cat > /tmp/debug.mjs <<'EOF'\nfrom './x'\nEOF"
    result = await RunTool().execute({"command": command}, ctx)
    assert result.success is True
    assert backend.last_code is not None
    assert "command =" in backend.last_code
    assert "from './x'" in backend.last_code
    assert not backend.last_code.lstrip().startswith("cat ")


async def test_cd_dotdot_from_root_is_contract_failure():
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=_FakeShortBackend(),  # type: ignore[arg-type]
        user_id="u",
    )
    ctx = replace(ctx, write_coordinator=MagicMock())
    result = await RunTool().execute({"command": "cd .."}, ctx)
    assert result.success is False
    assert result.contract_failure is True
    assert "工作区" in (result.error or "")


async def test_cloud_apt_is_contract_failure():
    ctx = ToolContext.create(
        execution_id="e",
        run_id="s",
        agent_id="worker",
        backend=_FakeShortBackend(),  # type: ignore[arg-type]
        user_id="u",
    )
    result = await RunTool(location="server").execute(
        {"command": "apt-get install p7zip-full"}, ctx
    )
    assert result.success is False
    assert result.contract_failure is True
    assert "固定菜单" in (result.error or "")
    local = await RunTool(location="local").execute(
        {"command": "apt-get install p7zip-full"}, ctx
    )
    assert local.success is True


def test_foreground_run_engine_wall_ignores_command_shape():
    from agentcore.core.types import ToolFace
    from agentcore.runtime.engine.timeout import resolve_tool_timeout
    from agentcore.tools.builtin.run_verify import _VERIFY_DISASTER_SECONDS
    from agentcore.tools.protocol import ToolSchema
    from agentcore.tools.sandbox.exec_env import _ENGINE_TIMEOUT_SLACK_SECONDS

    expected = float(_VERIFY_DISASTER_SECONDS + _ENGINE_TIMEOUT_SLACK_SECONDS)
    echo = {"command": "echo 1"}
    generate = {"command": "python generate.py"}
    verify = {"command": "pnpm test"}
    assert run_op_timeout_seconds(echo) == expected
    assert run_op_timeout_seconds(generate) == expected
    assert run_op_timeout_seconds(verify) == expected
    assert run_op_timeout_seconds(echo, location="local") == run_op_timeout_seconds(
        echo, location="server"
    )
    schema = ToolSchema(
        name="run",
        description="d",
        parameters={"type": "object", "properties": {}},
        face=ToolFace.EXECUTION,
    )
    assert resolve_tool_timeout(schema, echo, location="server") == expected
    assert resolve_tool_timeout(schema, verify, location="local") == expected
