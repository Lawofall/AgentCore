"""Unified command face — one model tool.

Industry shape (Cursor / Claude Code): the model types a human command.
Classification is ours: long-running / verify / short. Not three tools.
"""

from __future__ import annotations

from typing import Any, Literal

from agentcore.core.types import ToolApproval, ToolFace
from agentcore.runtime.command_policy import reject_cloud_system_install
from agentcore.tools.builtin.command_shape import classify_command_shape
from agentcore.tools.builtin.package_install import (
    command_payload_argvs,
    is_install_shaped_argv,
    is_safe_relpath,
    network_unavailable_code,
    network_unavailable_message,
    permission_allows_restricted_network,
    registry_pin_env,
    reject_registry_override_in_command,
    reject_workspace_cd,
    validate_install_argv,
)
from agentcore.tools.builtin.run_process import (
    process_manage,
    process_op_timeout_seconds,
)
from agentcore.tools.builtin.run_short import execute_short
from agentcore.tools.builtin.run_verify import (
    _VERIFY_DISASTER_SECONDS,
    execute_verify,
)
from agentcore.tools.builtin.shell_launcher import shell_command_runner
from agentcore.tools.protocol import ToolContext, ToolResult, ToolSchema
from agentcore.tools.registration import (
    AUDIENCE_BOTH,
    FileProductsContract,
    ToolRegistration,
    ToolSurface,
)
from agentcore.tools.sandbox.exec_env import _ENGINE_TIMEOUT_SLACK_SECONDS


def run_description(location: Literal["server", "local"] | None = None) -> str:
    if location == "local":
        where = "在用户本机工作区跑命令。"
    elif location == "server":
        where = "在云桌执行环境跑命令。公网 HTTP 与 web_fetch 同政策；私网不可达。"
    else:
        where = "在当前工作区跑命令。"
    return where


def run_op_timeout_seconds(
    arguments: dict[str, Any] | None = None,
    *,
    location: Literal["server", "local"] | None = None,
) -> float:
    """Engine wall: process manage / background start follow the terminal clock.

    Foreground uses the disaster cap. Command-shape classification does not pick
    this clock, and cloud desk boot lives in prepare / resume, not in ``run``.
    """
    del location
    args = arguments or {}
    shape = classify_command_shape(args)
    if shape.shape in ("process", "background"):
        return process_op_timeout_seconds(
            {
                "command": args.get("command"),
                "wait_for": args.get("wait_for"),
            }
        )
    return float(_VERIFY_DISASTER_SECONDS + _ENGINE_TIMEOUT_SLACK_SECONDS)


class RunTool:
    """Single model-facing command tool."""

    registration = ToolRegistration(
        surface=ToolSurface.BUILTIN,
        audience=AUDIENCE_BOTH,
        execution_class=True,
        needs_location=True,
        file_products=FileProductsContract.SELF_REPORT,
        produces_formats=(".xlsx", ".pptx"),
        catalog_summary="跑命令 / 启服",
        blurb="在工作区终端执行命令，或把本地服务拉起来",
    )

    def __init__(self, *, location: Literal["server", "local"] | None = None) -> None:
        self._location = location

    @property
    def schema(self) -> ToolSchema:
        return ToolSchema(
            name="run",
            description=run_description(self._location),
            parameters={
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "description": "要跑的命令，按人在终端里的写法。",
                    },
                    "cwd": {
                        "type": "string",
                        "description": "工作区相对目录。",
                    },
                    "background": {
                        "type": "boolean",
                        "default": False,
                        "description": "true=挂起不等结束（dev server / watch）。",
                    },
                    "wait_for": {
                        "type": "string",
                        "description": (
                            "匹配此正则再返回；省略则起来就返回。"
                        ),
                    },
                    "action": {
                        "type": "string",
                        "enum": ["read", "stop", "list"],
                        "description": "管理已有后台进程。新开命令不要填。",
                    },
                    "process_id": {
                        "type": "string",
                        "description": "read / stop 的进程 id（background 启动时返回）。",
                    },
                },
            },
            face=ToolFace.EXECUTION,
            approval=ToolApproval.GRANTABLE,
            timeout_seconds=None,
        )

    async def execute(self, arguments: dict[str, Any], context: ToolContext) -> ToolResult:
        command = str(arguments.get("command") or "").strip()
        shape = classify_command_shape(arguments)

        if shape.shape == "process":
            action = str(arguments.get("action") or "").strip().lower()
            return await self._dispatch_process(action, arguments, context)
        if shape.shape == "background":
            if not command:
                return _arg_error("background 启动需要 command")
            if self._location == "server":
                sys_err = reject_cloud_system_install(command)
                if sys_err:
                    return _arg_error(sys_err)
            cd_err = reject_workspace_cd(command)
            if cd_err:
                return _arg_error(cd_err)
            return await self._dispatch_start(arguments, context)
        if not command:
            return _arg_error("请提供 command，或用 action=list|read|stop 管理后台进程")
        if self._location == "server":
            sys_err = reject_cloud_system_install(command)
            if sys_err:
                return _arg_error(sys_err)
        cwd = str(arguments.get("cwd") or "").strip() or None
        if cwd is not None and not is_safe_relpath(cwd):
            return _arg_error(
                f"cwd 必须是工作区相对安全路径（禁止绝对路径 / ..）：{cwd}"
            )
        cd_err = reject_workspace_cd(command)
        if cd_err:
            return _arg_error(cd_err)
        if shape.shape == "verify":
            return await self._dispatch_verify(arguments, context, shape.payloads)
        return await self._dispatch_short(arguments, context)

    async def _dispatch_process(
        self,
        action: str,
        arguments: dict[str, Any],
        context: ToolContext,
    ) -> ToolResult:
        mapped = {
            "subcommand": action,
            "process_id": arguments.get("process_id"),
            "wait_for": arguments.get("wait_for"),
        }
        return await process_manage(
            {k: v for k, v in mapped.items() if v is not None},
            context,
        )

    async def _dispatch_start(
        self, arguments: dict[str, Any], context: ToolContext
    ) -> ToolResult:
        mapped = {
            "subcommand": "start",
            "command": arguments.get("command"),
            "cwd": arguments.get("cwd"),
            "wait_for": arguments.get("wait_for"),
        }
        return await process_manage(
            {k: v for k, v in mapped.items() if v is not None},
            context,
        )

    async def _dispatch_verify(
        self,
        arguments: dict[str, Any],
        context: ToolContext,
        payloads: tuple[tuple[str, ...], ...],
    ) -> ToolResult:
        command = str(arguments.get("command") or "").strip()
        cwd = str(arguments.get("cwd") or "").strip() or None
        # Always pass the human command through so `--filter` / package scripts
        # are not rewritten. The verify kernel still parses test/typecheck-shaped output.
        payload: dict[str, Any] = {
            "check": "command",
            "command": command,
        }
        if cwd:
            payload["working_directory"] = cwd
        return await execute_verify(
            {k: v for k, v in payload.items() if v is not None},
            context,
            resolved_payloads=[list(segment) for segment in payloads],
        )

    async def _dispatch_short(
        self, arguments: dict[str, Any], context: ToolContext
    ) -> ToolResult:
        command = str(arguments.get("command") or "").strip()
        cwd = str(arguments.get("cwd") or "").strip() or None
        payloads = command_payload_argvs(command)
        install_payloads = [p for p in payloads if is_install_shaped_argv(p)]
        for payload_argv in install_payloads:
            install_err = validate_install_argv(payload_argv)
            if install_err:
                return _arg_error(install_err)
        if install_payloads:
            reg_err = reject_registry_override_in_command(command)
            if reg_err:
                return _arg_error(reg_err)
            if not permission_allows_restricted_network(context.permission_axes):
                msg = network_unavailable_message()
                return ToolResult(
                    tool_call_id="",
                    success=False,
                    output=msg,
                    error=msg,
                    duration_ms=0,
                    contract_failure=True,
                    metadata={"code": network_unavailable_code()},
                )
        short_args: dict[str, Any] = {
            "code": shell_command_runner(command, chdir=cwd),
            "language": "python",
            "timeout_seconds": _VERIFY_DISASTER_SECONDS,
        }
        if install_payloads:
            short_args["env"] = registry_pin_env()
        return await execute_short(
            {k: v for k, v in short_args.items() if v is not None},
            context,
            location=self._location,
        )


def _arg_error(error: str) -> ToolResult:
    return ToolResult(
        tool_call_id="",
        success=False,
        output="",
        error=error,
        duration_ms=0,
        contract_failure=True,
        metadata={"code": "run_contract"},
    )
