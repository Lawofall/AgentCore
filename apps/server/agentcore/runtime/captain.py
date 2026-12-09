"""Single-agent turn executor / resumer entry points and minimal captain types.

Replaces the multi-agent ``runtime/runs/`` package with a lean, self-contained
single-agent runner over :func:`agentcore.runtime.engine.react_loop`.
"""

from __future__ import annotations

import time
from collections.abc import Awaitable, Callable
from dataclasses import asdict, dataclass, field, replace
from enum import StrEnum
from typing import TYPE_CHECKING, Any

from agentcore.core.log_context import log_context
from agentcore.core.logging import get_logger
from agentcore.core.text import truncate_head_tail
from agentcore.llm.pricing import calculate_cost
from agentcore.llm.profiles import ProfileParams
from agentcore.llm.provider.protocol import LLMMessage, LLMProvider, TokenUsage
from agentcore.runtime.approvals import ApprovalGate
from agentcore.runtime.engine import ReactLoopOut, react_loop
from agentcore.runtime.engine.error_signal import run_error_signal
from agentcore.runtime.engine.salvage import (
    content_from_transcript,
    freeze_partial_transcript,
)
from agentcore.runtime.events import EventSink, FinishReason, run_context, tool_progress
from agentcore.runtime.evidence_ledger import EvidenceLedgerCore
from agentcore.runtime.facts import MessageFinalFact, record_turn_fact
from agentcore.runtime.suspension import captain_transcript
from agentcore.runtime.terminal import TERMINAL_PHASES, RunPhase
from agentcore.tools.protocol import ToolContext
from agentcore.tools.registry import ToolRegistry

if TYPE_CHECKING:
    pass

logger = get_logger(__name__)

# Cap non-system context blocks sent over run_context so huge user inputs don't bloat the journal.
_CONTEXT_BLOCK_BODY_CAP = 12_000
_MATERIALS_HEADING = "本轮材料"


class RunKind(StrEnum):
    """Single-agent turn run kind."""

    CAPTAIN = "captain"


@dataclass(frozen=True)
class ContextBlock:
    """One labeled context block surfaced in the turn's「收到的上下文」dialog."""

    channel: str
    heading: str
    body: str
    chars: int | None = None
    truncated: bool = False
    source_role: str | None = None
    source_run_id: str | None = None
    fidelity: str | None = None
    files: list[str] = field(default_factory=list)


@dataclass
class RunSpec:
    """Minimal spec for the turn's main single-agent run."""

    run_id: str
    agent_id: str = ""
    agent_name: str = ""
    role: str = "Assistant"
    task: str = ""
    kind: RunKind = RunKind.CAPTAIN
    model: str | None = None
    depth: int = 0
    parent_run_id: str | None = None


@dataclass
class RunState:
    """Terminal state returned by the single-agent turn executor."""

    phase: RunPhase = RunPhase.COMPLETED
    content: str = ""
    reasoning: str = ""
    model: str = ""
    duration_ms: int = 0
    rounds: int = 0
    usage: dict[str, Any] = field(default_factory=dict)
    cost: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    retryable: bool = True
    error_code: str = ""
    retry_after: float | None = None
    transcript: list[LLMMessage] | None = None
    finish_override: FinishReason | None = None
    received_context: list[ContextBlock] = field(default_factory=list)
    files_touched: list[str] = field(default_factory=list)


def run_wire_reasoning_effort(model: str, profile: ProfileParams) -> str | None:
    """Vendor token this run would send, or None when the leaf omits the field."""
    from agentcore.llm.provider.wire_dialect import effective_reasoning_effort

    return effective_reasoning_effort(
        model,
        thinking=profile.thinking,
        stored=profile.reasoning_effort,
    )


def resolve_finish_override(sink: list[FinishReason]) -> FinishReason | None:
    """Terminal finish stamp = last append on the chronological override sink."""
    return sink[-1] if sink else None


def _priced_failure(
    error: str,
    *,
    model: str | None,
    usage: TokenUsage,
    rounds: int,
    duration_ms: int,
    retryable: bool = True,
    error_code: str = "",
    retry_after: float | None = None,
    transcript: list[LLMMessage] | None = None,
    content: str = "",
) -> RunState:
    """Build a FAILED RunState carrying any tokens spent before the exception."""
    has_usage = bool(usage.input_tokens or usage.output_tokens)
    usage_dict = usage.as_dict() if has_usage else {}
    cost_dict = asdict(calculate_cost(model, usage)) if (model and has_usage) else {}
    return RunState(
        phase=RunPhase.FAILED,
        content=content,
        model=model or "",
        duration_ms=duration_ms,
        rounds=rounds,
        usage=usage_dict,
        cost=cost_dict,
        error=error,
        retryable=retryable,
        error_code=error_code,
        retry_after=retry_after,
        transcript=transcript,
    )


def _materials_block(body: str) -> ContextBlock | None:
    text = (body or "").strip()
    if not text:
        return None
    return ContextBlock(channel="materials", heading=_MATERIALS_HEADING, body=text)


def _tool_name_by_call_id(history: list[dict]) -> dict[str, str]:
    names: dict[str, str] = {}
    for message in history:
        if not isinstance(message, dict):
            continue
        for raw in message.get("tool_calls") or []:
            if not isinstance(raw, dict):
                continue
            call_id = str(raw.get("id") or "").strip()
            function = raw.get("function")
            fn = function if isinstance(function, dict) else {}
            name = str(fn.get("name") or "").strip()
            if call_id and name:
                names[call_id] = name
    return names


def _format_captain_history(history: list[dict]) -> tuple[str, int]:
    from agentcore.runtime.resolve.prompt.envelope import (
        IN_HISTORY_SYSTEM_ORIGIN,
        is_turn_envelope_content,
    )

    names = _tool_name_by_call_id(history)
    chunks: list[str] = []
    injected = 0
    for message in history:
        if not isinstance(message, dict):
            continue
        content = message.get("content") or ""
        if not isinstance(content, str):
            content = str(content)
        if not content.strip():
            continue
        if message.get("origin") == IN_HISTORY_SYSTEM_ORIGIN:
            continue
        if is_turn_envelope_content(content):
            continue
        role = str(message.get("role") or "")
        if role not in ("user", "assistant", "tool", "system"):
            role = "other"
        header = f"@@{role} {len(content)}"
        if role == "tool":
            name = names.get(str(message.get("tool_call_id") or "").strip(), "")
            if name:
                header += f" {name}"
        chunks.append(f"{header}\n{content}\n")
        injected += len(content)
    return "".join(chunks), injected


def _format_tool_param(name: str, spec: object, required: bool) -> str:
    req = "必填" if required else "可选"
    if not isinstance(spec, dict):
        return f"- `{name}`: any（{req}）"
    typ = spec.get("type")
    if isinstance(typ, list):
        type_s = " | ".join(str(t) for t in typ if t)
    elif isinstance(typ, str) and typ.strip():
        type_s = typ.strip()
    else:
        type_s = "any"
    desc = str(spec.get("description") or "").strip()
    desc_line = desc.split("\n", 1)[0].strip() if desc else ""
    extra = f"— {desc_line}" if desc_line else ""
    return f"- `{name}`: {type_s}（{req}）{extra}"


def _render_offered_tools(tool_defs: list[dict]) -> str:
    parts: list[str] = []
    for raw in tool_defs:
        fn = raw.get("function") if isinstance(raw.get("function"), dict) else raw
        if not isinstance(fn, dict):
            continue
        name = str(fn.get("name") or "").strip() or "?"
        desc = str(fn.get("description") or "").strip()
        desc_line = desc.split("\n", 1)[0].strip() if desc else ""
        lines = [f"**{name}**"]
        if desc_line:
            lines.append(desc_line)
        params = fn.get("parameters")
        props = params.get("properties") if isinstance(params, dict) else None
        required_raw = params.get("required") if isinstance(params, dict) else None
        required = (
            {str(item) for item in required_raw if isinstance(item, str) and item.strip()}
            if isinstance(required_raw, list)
            else set()
        )
        if isinstance(props, dict) and props:
            lines.append("")
            for pname, spec in props.items():
                lines.append(_format_tool_param(str(pname), spec, pname in required))
        parts.append("\n".join(lines))
    return "\n\n".join(parts)


def _offered_tools_block(tool_defs: list[dict] | None) -> ContextBlock | None:
    if not tool_defs:
        return None
    body = _render_offered_tools(tool_defs)
    if not body.strip():
        return None
    return ContextBlock(
        channel="tools",
        heading="本回合工具（开场发给模型的工具表）",
        body=body,
    )


def _build_captain_context_blocks(
    chat_system_prompt: str,
    history: list[dict],
    user_message: str,
    tool_defs: list[dict] | None = None,
    turn_envelope: str = "",
    materials_body: str = "",
) -> list[ContextBlock]:
    from agentcore.runtime.resolve.prompt.envelope import visualization_system_body

    blocks: list[ContextBlock] = [
        ContextBlock(
            channel="system",
            heading="系统提示（本回合实际遵循的系统指令）",
            body=visualization_system_body(chat_system_prompt, turn_envelope),
        )
    ]
    tools_block = _offered_tools_block(tool_defs)
    if tools_block is not None:
        blocks.append(tools_block)
    history_text, history_chars = _format_captain_history(history)
    if history_text:
        blocks.append(
            ContextBlock(
                channel="history",
                heading="对话历史（本回合之前的往来）",
                body=history_text,
                chars=history_chars,
            )
        )
    blocks.append(ContextBlock(channel="request", heading="原始用户请求", body=user_message))
    materials = _materials_block(materials_body)
    if materials is not None:
        blocks.append(materials)
    return blocks


def _context_block_payloads(blocks: list[ContextBlock]) -> list[dict[str, Any]]:
    payloads: list[dict[str, Any]] = []
    for b in blocks:
        body = b.body
        truncated = b.truncated
        if b.channel != "system" and len(body) > _CONTEXT_BLOCK_BODY_CAP:
            body = truncate_head_tail(body, _CONTEXT_BLOCK_BODY_CAP)
            truncated = True
        payloads.append(
            {
                "channel": b.channel,
                "heading": b.heading,
                "body": body,
                "chars": len(b.body) if b.chars is None else b.chars,
                "truncated": truncated,
                "source_role": b.source_role,
                "source_run_id": b.source_run_id,
                "fidelity": b.fidelity,
                "files": list(b.files),
            }
        )
    return payloads


def build_captain_executor(
    *,
    llm: LLMProvider,
    tools: ToolRegistry,
    sink: EventSink,
    base_tool_context: ToolContext,
    chat_system_prompt: str,
    history: list[dict],
    user_message: str,
    profile: ProfileParams,
    turn_model: str,
    citation_sink: list[dict],
    approval_gate: ApprovalGate | None,
    supports_tools: bool | None = None,
    turn_evidence_ledger: EvidenceLedgerCore | None = None,
    native_image_parts: list[dict] | None = None,
    chat_envelope: str = "",
    chat_system_in_history: str = "",
    opening_tool_defs: list[dict] | None = None,
    materials_body: str = "",
) -> Callable[[RunSpec], Awaitable[RunState]]:
    """Build the executor for a fresh single-agent turn."""
    from agentcore.llm.provider.protocol import build_multimodal_user_content
    from agentcore.runtime.resolve.prompt.envelope import opening_ceo_messages

    utterance = (user_message or "").strip()
    materials = (materials_body or "").strip()
    if utterance and materials:
        captain_user_text = f"{utterance}\n\n{materials}"
    else:
        captain_user_text = utterance or materials
    user_content = build_multimodal_user_content(
        captain_user_text, native_image_parts or []
    )

    async def execute(spec: RunSpec) -> RunState:
        tool_ctx = replace(
            base_tool_context, run_id=spec.run_id, agent_id=spec.agent_id or spec.run_id
        )
        messages = opening_ceo_messages(
            system_prompt=chat_system_prompt,
            history=history,
            turn_envelope=chat_envelope,
            user_content=user_content,
            in_history_system=chat_system_in_history,
        )
        from agentcore.runtime.engine.governance import resolve_openai_tool_defs

        if supports_tools is False:
            opening_tools = None
        elif opening_tool_defs is not None:
            opening_tools = opening_tool_defs
        else:
            opening_tools = resolve_openai_tool_defs(tools, None, set())
        return await _drive_captain_loop(
            spec=spec,
            messages=messages,
            received_blocks=_build_captain_context_blocks(
                chat_system_in_history or chat_system_prompt,
                history,
                user_message,
                tool_defs=opening_tools,
                turn_envelope=chat_envelope,
                materials_body=materials_body,
            ),
            llm=llm,
            tools=tools,
            sink=sink,
            tool_ctx=tool_ctx,
            profile=profile,
            turn_model=turn_model,
            citation_sink=citation_sink,
            approval_gate=approval_gate,
            supports_tools=supports_tools,
            turn_evidence_ledger=turn_evidence_ledger,
            opening_tool_defs=opening_tools,
        )

    return execute


def build_captain_resumer(
    *,
    llm: LLMProvider,
    tools: ToolRegistry,
    sink: EventSink,
    base_tool_context: ToolContext,
    profile: ProfileParams,
    turn_model: str,
    citation_sink: list[dict],
    approval_gate: ApprovalGate | None,
    supports_tools: bool | None = None,
    controller_seed: dict | None = None,
    turn_evidence_ledger: EvidenceLedgerCore | None = None,
) -> Callable[[RunSpec, list[LLMMessage]], Awaitable[RunState]]:
    """Build the executor for a resumed single-agent turn (after ask_user or continue)."""

    async def execute(spec: RunSpec, messages: list[LLMMessage]) -> RunState:
        tool_ctx = replace(
            base_tool_context, run_id=spec.run_id, agent_id=spec.agent_id or spec.run_id
        )
        from agentcore.observability.session_llm_header import (
            hydrate_session_header,
            pin_chat_tools,
        )
        from agentcore.runtime.engine.governance import resolve_openai_tool_defs

        opening_tools: list[dict] | None
        if supports_tools is False:
            opening_tools = None
        else:
            await hydrate_session_header(tool_ctx.conversation_id or "")
            live = resolve_openai_tool_defs(tools, None, set()) or []
            opening_tools = pin_chat_tools(
                tool_ctx.conversation_id or "",
                live,
                allow_header_change=False,
            )
        return await _drive_captain_loop(
            spec=spec,
            messages=messages,
            llm=llm,
            tools=tools,
            sink=sink,
            tool_ctx=tool_ctx,
            profile=profile,
            turn_model=turn_model,
            citation_sink=citation_sink,
            approval_gate=approval_gate,
            supports_tools=supports_tools,
            controller_seed=controller_seed,
            turn_evidence_ledger=turn_evidence_ledger,
            opening_tool_defs=opening_tools,
        )

    return execute


async def _drive_captain_loop(
    *,
    spec: RunSpec,
    messages: list[LLMMessage],
    received_blocks: list[ContextBlock] | None = None,
    llm: LLMProvider,
    tools: ToolRegistry,
    sink: EventSink,
    tool_ctx: ToolContext,
    profile: ProfileParams,
    turn_model: str,
    citation_sink: list[dict],
    approval_gate: ApprovalGate | None,
    supports_tools: bool | None = None,
    controller_seed: dict | None = None,
    turn_evidence_ledger: EvidenceLedgerCore | None = None,
    opening_tool_defs: list[dict] | None = None,
) -> RunState:
    agent_id = spec.agent_id or spec.run_id
    if received_blocks is not None:
        sink.emit(run_context(spec.run_id, agent_id, _context_block_payloads(received_blocks)))
    start = time.monotonic()
    token = captain_transcript.set(messages)
    inflight: list[TokenUsage] = []
    inflight_rounds: list[int] = []
    finish_override: list[FinishReason] = []
    loop_out = ReactLoopOut(
        rounds=inflight_rounds,
        citations=citation_sink,
        usage=inflight,
        finish_override=finish_override,
    )
    try:
        with log_context(
            run_id=spec.run_id,
            agent_id=agent_id,
            cost_role="captain",
            persona="Assistant",
        ):
            content, reasoning, usage, rounds = await react_loop(
                messages=messages,
                llm=llm,
                tools=tools,
                sink=sink,
                tool_context=tool_ctx,
                profile=profile,
                turn_model=turn_model,
                on_tool_progress=lambda tool, chars: sink.emit(tool_progress(tool, chars)),
                annotate_citations=True,
                turn_evidence_ledger=turn_evidence_ledger,
                ledger_registrant="ceo",
                approval_gate=approval_gate,
                out=loop_out,
                run_id=spec.run_id,
                role="captain",
                deliverable_only=True,
                supports_tools=supports_tools,
                controller_seed=controller_seed,
                opening_tool_defs=opening_tool_defs,
            )
        duration_ms = int((time.monotonic() - start) * 1000)
        usage_dict = usage.as_dict()
        cost = asdict(calculate_cost(turn_model, usage))
        record_turn_fact(
            MessageFinalFact(run_id=spec.run_id, content=content, reasoning=reasoning).to_fact()
        )
        return RunState(
            phase=RunPhase.COMPLETED,
            content=content,
            reasoning=reasoning,
            model=turn_model,
            duration_ms=duration_ms,
            rounds=rounds,
            usage=usage_dict,
            cost=cost,
            finish_override=resolve_finish_override(finish_override),
            received_context=received_blocks or [],
        )
    except Exception as e:  # noqa: BLE001 — surface any failure to UI/state
        duration_ms = int((time.monotonic() - start) * 1000)
        partial = inflight[0] if inflight else TokenUsage()
        signal = run_error_signal(e)
        logger.error(
            "run.captain_failed",
            run_id=spec.run_id,
            error=str(signal.exc),
            retryable=signal.retryable,
            error_code=signal.error_code,
            exc_info=True,
        )
        frozen = freeze_partial_transcript(messages) if messages else []
        failed = _priced_failure(
            str(signal.exc),
            model=turn_model,
            usage=partial,
            rounds=inflight_rounds[0] if inflight_rounds else 0,
            duration_ms=duration_ms,
            retryable=signal.retryable,
            error_code=signal.error_code or "",
            retry_after=signal.retry_after,
            transcript=frozen or None,
            content=content_from_transcript(frozen) if frozen else "",
        )
        return replace(failed, finish_override=resolve_finish_override(finish_override))
    finally:
        try:
            from agentcore.runtime.browser.registry import default_browser_session_registry

            default_browser_session_registry().unbind_run(spec.run_id)
        except Exception:  # noqa: BLE001
            logger.warning("browser.unbind_run_failed", run_id=spec.run_id)
        captain_transcript.reset(token)
