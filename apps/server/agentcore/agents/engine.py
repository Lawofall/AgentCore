"""Stateless single-turn ReAct execution loop for the new Agent architecture.

Strict unidirectional layering:
  - Depends ONLY on ``llm/provider/protocol`` (never imports ``db/`` or ``agents/service``).
  - Emits the minimal 8-event contract via ``on_event`` callback.
  - Enforces unattended circuit breakers: max steps, wall-clock timeout, and spin-breaker.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal, Protocol

from agentcore.llm.provider.protocol import (
    LLMMessage,
    LLMProvider,
    LLMRequest,
    TokenUsage,
    ToolCall,
    ToolCallFunction,
)

EventCallback = Callable[[dict[str, Any]], Awaitable[None] | None]
InteractionCallback = Callable[
    [Literal["ask_user", "approval"], dict[str, Any]], Awaitable[dict[str, Any]]
]
PersistStepCallback = Callable[
    [str, str | None, list[dict[str, Any]]], Awaitable[None] | None
]


class AgentTool(Protocol):
    """Minimal protocol for every tool wired into an Agent turn."""

    @property
    def name(self) -> str: ...

    @property
    def description(self) -> str: ...

    @property
    def parameters(self) -> dict[str, Any]: ...

    def needs_approval(self, args: dict[str, Any]) -> bool: ...

    async def execute(self, args: dict[str, Any]) -> str: ...


@dataclass
class FunctionAgentTool:
    """Ergonomic dataclass implementation of :class:`AgentTool`.

    `handler` may return either the model-facing text, or `(text, display)` —
    `display` is the tool's render-oriented payload (web hits, page title, diff…),
    carried to the UI verbatim so it never has to parse the result string.
    """

    name: str
    description: str
    parameters: dict[str, Any]
    handler: Callable[
        [dict[str, Any]],
        Awaitable[str | tuple[str, dict[str, Any] | None]],
    ]
    approval_check: Callable[[dict[str, Any]], bool] | None = None

    def needs_approval(self, args: dict[str, Any]) -> bool:
        return bool(self.approval_check(args)) if self.approval_check is not None else False

    async def execute(self, args: dict[str, Any]) -> str:
        text, _display = await self.execute_with_display(args)
        return text

    async def execute_with_display(
        self, args: dict[str, Any]
    ) -> tuple[str, dict[str, Any] | None]:
        out = await self.handler(args)
        if isinstance(out, tuple):
            text, display = out
            return text, display
        return out, None

    def to_openai_schema(self) -> dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


@dataclass
class TurnResult:
    content: str = ""
    reasoning: str | None = None
    tool_steps: list[dict[str, Any]] = field(default_factory=list)
    usage: TokenUsage = field(default_factory=TokenUsage)
    rounds: int = 0
    stopped_reason: str = "completed"


async def _maybe_await(res: Awaitable[None] | None) -> None:
    if res is not None:
        await res


def _to_openai_tools(tools: Mapping[str, AgentTool]) -> list[dict[str, Any]] | None:
    if not tools:
        return None
    return [
        {
            "type": "function",
            "function": {
                "name": tool.name,
                "description": tool.description,
                "parameters": tool.parameters,
            },
        }
        for tool in tools.values()
    ]


def _parse_tool_args(raw: str) -> tuple[dict[str, Any], str | None]:
    text = (raw or "").strip()
    if not text:
        return {}, None
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError as exc:
        return {}, f"工具参数 JSON 解析失败: {exc}"
    if not isinstance(parsed, dict):
        return {}, "工具参数必须为 JSON 对象"
    return parsed, None


async def run_react_turn(
    *,
    provider: LLMProvider,
    model: str,
    system_prompt: str,
    history: list[LLMMessage],
    tools: Mapping[str, AgentTool],
    on_event: EventCallback,
    on_interaction: InteractionCallback | None = None,
    on_step_persist: PersistStepCallback | None = None,
    max_steps: int = 25,
    timeout_seconds: float = 300.0,
    max_consecutive_errors: int = 4,
    temperature: float = 0.7,
) -> TurnResult:
    """Execute one ReAct turn until completion, cancellation, or circuit breaker."""
    started_at = time.monotonic()
    messages: list[LLMMessage] = [LLMMessage(role="system", content=system_prompt), *history]
    tool_defs = _to_openai_tools(tools)

    accumulated_content_parts: list[str] = []
    accumulated_reasoning_parts: list[str] = []
    tool_steps: list[dict[str, Any]] = []
    total_usage = TokenUsage()
    consecutive_error_sig: str | None = None
    consecutive_error_count = 0
    rounds = 0

    for step_idx in range(max_steps):
        if time.monotonic() - started_at > timeout_seconds:
            notice = "\n\n（已达到单回合运行时间上限，当前进度已保存。）"
            accumulated_content_parts.append(notice)
            await _maybe_await(on_event({"type": "content_delta", "delta": notice}))
            return TurnResult(
                content="".join(accumulated_content_parts),
                reasoning="".join(accumulated_reasoning_parts) or None,
                tool_steps=tool_steps,
                usage=total_usage,
                rounds=rounds,
                stopped_reason="timeout",
            )

        rounds = step_idx + 1
        req = LLMRequest(
            messages=messages,
            model=model,
            temperature=temperature,
            tools=tool_defs,
            stream=True,
            scenario="agent",
        )

        round_content: list[str] = []
        round_reasoning: list[str] = []
        raw_calls: dict[int, dict[str, str]] = {}
        thinking_blocks: list[dict] | None = None

        async for chunk in provider.stream(req):
            if chunk.stream_reset:
                round_content.clear()
                round_reasoning.clear()
                raw_calls.clear()
                continue
            if chunk.delta_reasoning:
                round_reasoning.append(chunk.delta_reasoning)
                accumulated_reasoning_parts.append(chunk.delta_reasoning)
                await _maybe_await(
                    on_event({"type": "reasoning_delta", "delta": chunk.delta_reasoning})
                )
            if chunk.delta_content:
                round_content.append(chunk.delta_content)
                accumulated_content_parts.append(chunk.delta_content)
                await _maybe_await(
                    on_event({"type": "content_delta", "delta": chunk.delta_content})
                )
            if chunk.delta_tool_calls:
                for tc in chunk.delta_tool_calls:
                    entry = raw_calls.setdefault(
                        tc.index, {"id": "", "name": "", "arguments": ""}
                    )
                    if tc.id:
                        entry["id"] = tc.id
                    if tc.function_name:
                        entry["name"] += tc.function_name
                    if tc.arguments_delta:
                        entry["arguments"] += tc.arguments_delta
            if chunk.usage is not None:
                total_usage = total_usage + chunk.usage
            if chunk.thinking_blocks:
                thinking_blocks = chunk.thinking_blocks

        parsed_calls: list[ToolCall] = []
        for idx in sorted(raw_calls):
            entry = raw_calls[idx]
            call_id = entry["id"] or f"call_{rounds}_{idx}"
            parsed_calls.append(
                ToolCall(
                    id=call_id,
                    function=ToolCallFunction(
                        name=entry["name"].strip(),
                        arguments=entry["arguments"],
                    ),
                )
            )

        round_text = "".join(round_content)
        round_reason = "".join(round_reasoning) or None

        if not parsed_calls:
            return TurnResult(
                content="".join(accumulated_content_parts),
                reasoning="".join(accumulated_reasoning_parts) or None,
                tool_steps=tool_steps,
                usage=total_usage,
                rounds=rounds,
                stopped_reason="completed",
            )

        messages.append(
            LLMMessage(
                role="assistant",
                content=round_text or None,
                tool_calls=parsed_calls,
                reasoning_content=round_reason,
                thinking_blocks=thinking_blocks,
            )
        )

        # Execute each tool call in this round
        spin_tripped = False
        for call in parsed_calls:
            t_name = call.function.name
            args, parse_err = _parse_tool_args(call.function.arguments)
            await _maybe_await(
                on_event(
                    {
                        "type": "tool_start",
                        "tool_call_id": call.id,
                        "name": t_name,
                        "args": args,
                    }
                )
            )
            t0 = time.monotonic()
            ok = True
            result_text = ""
            display: dict[str, Any] | None = None

            if parse_err is not None:
                ok = False
                result_text = parse_err
            elif t_name == "ask_user":
                if on_interaction is None:
                    ok = False
                    result_text = "当前环境不支持交互提问。"
                else:
                    reply = await on_interaction("ask_user", args)
                    result_text = json.dumps(reply, ensure_ascii=False)
            elif t_name not in tools:
                ok = False
                result_text = f"未知工具: {t_name}"
            else:
                tool = tools[t_name]
                approved = True
                if tool.needs_approval(args):
                    if on_interaction is None:
                        approved = False
                        ok = False
                        result_text = "需要用户审批，但当前环境无审批通道。"
                    else:
                        decision = await on_interaction(
                            "approval",
                            {"tool_name": t_name, "args": args},
                        )
                        if not decision.get("approved", False):
                            approved = False
                            ok = False
                            reason = decision.get("reason") or "用户拒绝了该操作"
                            result_text = f"操作被拒绝: {reason}"
                if approved:
                    try:
                        # Tools may hand back a render payload alongside the text.
                        detailed = getattr(tool, "execute_with_display", None)
                        if detailed is not None:
                            result_text, display = await detailed(args)
                        else:
                            result_text = await tool.execute(args)
                    except asyncio.CancelledError:
                        raise
                    except Exception as exc:  # noqa: BLE001
                        ok = False
                        result_text = f"工具执行失败: {exc}"

            duration_ms = int((time.monotonic() - t0) * 1000)
            step_record = {
                "id": call.id,
                "name": t_name,
                "args": args,
                "result": result_text[:4000],
                "ok": ok,
                "duration_ms": duration_ms,
                "display": display,
            }
            tool_steps.append(step_record)
            await _maybe_await(
                on_event(
                    {
                        "type": "tool_end",
                        "tool_call_id": call.id,
                        "name": t_name,
                        "result": step_record["result"],
                        "ok": ok,
                        "duration_ms": duration_ms,
                        "display": display,
                    }
                )
            )
            if on_step_persist is not None:
                await _maybe_await(
                    on_step_persist(
                        "".join(accumulated_content_parts),
                        "".join(accumulated_reasoning_parts) or None,
                        list(tool_steps),
                    )
                )

            messages.append(
                LLMMessage(role="tool", content=result_text, tool_call_id=call.id)
            )

            # Consecutive identical-error spin breaker
            if not ok:
                sig = f"{t_name}:{result_text[:200]}"
                if sig == consecutive_error_sig:
                    consecutive_error_count += 1
                else:
                    consecutive_error_sig = sig
                    consecutive_error_count = 1
                if consecutive_error_count >= max_consecutive_errors:
                    spin_tripped = True
                    break
            else:
                consecutive_error_sig = None
                consecutive_error_count = 0

        if spin_tripped:
            notice = "\n\n（连续多次遇到相同错误，已自动熔断停止，请查看上方工具记录。）"
            accumulated_content_parts.append(notice)
            await _maybe_await(on_event({"type": "content_delta", "delta": notice}))
            return TurnResult(
                content="".join(accumulated_content_parts),
                reasoning="".join(accumulated_reasoning_parts) or None,
                tool_steps=tool_steps,
                usage=total_usage,
                rounds=rounds,
                stopped_reason="spin_breaker",
            )

    notice = f"\n\n（已达到单回合最大步数上限 {max_steps}，当前进度已保存。）"
    accumulated_content_parts.append(notice)
    await _maybe_await(on_event({"type": "content_delta", "delta": notice}))
    return TurnResult(
        content="".join(accumulated_content_parts),
        reasoning="".join(accumulated_reasoning_parts) or None,
        tool_steps=tool_steps,
        usage=total_usage,
        rounds=rounds,
        stopped_reason="max_steps",
    )
