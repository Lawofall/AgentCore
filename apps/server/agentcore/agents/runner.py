"""Unified Agent turn orchestrator (``enqueue_agent_turn`` + live/post-restart resume).

Bridges:
- ``AgentService`` / ``AgentRepository`` / ``AgentMessageRepository`` (DB)
- ``AgentFileStore`` (zero-cache direct disk reads)
- ``build_agent_system_prompt`` (4-tier context assembly)
- ``build_agent_tools`` (local tools + Master-only 4 primitives)
- ``run_react_turn`` (stateless ReAct loop)
- ``AgentRunHub`` (per-Agent FIFO queue, live SSE broadcast, in-process Future wake)
- ``EventPublisher`` (account-level ``/v1/realtime`` ``agent_state`` signal)
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from agentcore.agents.context import (
    AGENT_HISTORY_WINDOW,
    MASTER_HISTORY_WINDOW,
    build_agent_system_prompt,
    history_messages_to_llm,
)
from agentcore.agents.engine import run_react_turn
from agentcore.agents.files import AgentFileStore, default_workspace_dir, get_agent_file_store
from agentcore.agents.hub import AgentLiveState, AgentRunHub, agent_hub
from agentcore.agents.service import AgentService
from agentcore.agents.tools import build_agent_tools
from agentcore.core.errors import ConflictError, NotFoundError, ValidationError
from agentcore.core.logging import get_logger
from agentcore.core.types import new_id
from agentcore.db.base import async_session_factory
from agentcore.db.models import Agent, AgentMessage
from agentcore.llm.provider.protocol import LLMProvider, TokenUsage
from agentcore.realtime.events import EventPublisher, NullEventPublisher

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class ResolvedAgentLLM:
    provider: LLMProvider
    model: str
    owns_provider: bool = True
    credential_source: Literal["user", "platform", "vendor"] = "user"
    platform_credential_id: str | None = None


ProviderResolver = Callable[[AsyncSession, str, Agent], Awaitable[ResolvedAgentLLM]]


def _default_publisher() -> EventPublisher:
    try:
        from agentcore.realtime.hub import default_event_hub

        return default_event_hub()
    except Exception:  # noqa: BLE001
        return NullEventPublisher()


async def default_provider_resolver(
    session: AsyncSession,
    user_id: str,
    agent: Agent,
    *,
    file_store: AgentFileStore | None = None,
) -> ResolvedAgentLLM:
    """Resolve account default model (or Master override slot) and build an ``LLMProvider``."""
    from agentcore.billing.gate import preflight_resolved_llm_credentials
    from agentcore.core.errors import (
        BYOK_KEY_REQUIRED_MESSAGE,
        BYOKKeyMissingError,
        PlatformBillingUnavailableError,
    )
    from agentcore.db.repositories import UserRepository
    from agentcore.llm.factory import build_provider
    from agentcore.llm.resolve import ModelSelection, resolve_account_default_model

    user = await UserRepository(session).get_by_id(user_id)
    if user is None:
        raise NotFoundError("用户不存在")

    fs = file_store or get_agent_file_store()
    user_cfg = fs.read_user_settings(user_id)
    per_agent_slot = fs.get_agent_model_override(user_id, agent.id, is_master=agent.is_master)
    candidate_slots: list[object] = [per_agent_slot]
    if agent.is_master:
        candidate_slots.extend([user_cfg.get("master_model"), user_cfg.get("default_model")])
    else:
        candidate_slots.append(user_cfg.get("default_model"))

    for slot in candidate_slots:
        if not (isinstance(slot, dict) and isinstance(slot.get("model"), str) and slot["model"].strip()):
            continue
        origin: Literal["platform", "byok"] = "platform" if slot.get("origin") == "platform" else "byok"
        candidate = ModelSelection(
            model=slot["model"].strip(),
            origin=origin,
            provider_id=slot.get("provider_id") if origin == "byok" else None,
        )
        try:
            creds = await preflight_resolved_llm_credentials(
                session=session,
                user=user,
                byok_missing_message=BYOK_KEY_REQUIRED_MESSAGE,
                selection=candidate,
            )
            provider = build_provider(creds, purpose="user_facing")
            cred_source: Literal["user", "platform", "vendor"] = (
                "platform" if creds is not None and creds.source == "platform" else "user"
            )
            return ResolvedAgentLLM(
                provider=provider,
                model=candidate.model,
                owns_provider=True,
                credential_source=cred_source,
                platform_credential_id=getattr(creds, "platform_credential_id", None),
            )
        except (BYOKKeyMissingError, PlatformBillingUnavailableError):
            continue

    selection = await resolve_account_default_model(session, user_id)
    creds = await preflight_resolved_llm_credentials(
        session=session,
        user=user,
        byok_missing_message=BYOK_KEY_REQUIRED_MESSAGE,
        selection=selection,
    )
    provider = build_provider(creds, purpose="user_facing")
    cred_source = "platform" if creds is not None and creds.source == "platform" else "user"
    return ResolvedAgentLLM(
        provider=provider,
        model=selection.model,
        owns_provider=True,
        credential_source=cred_source,
        platform_credential_id=getattr(creds, "platform_credential_id", None),
    )


def _usage_to_dict(usage: TokenUsage) -> dict[str, Any]:
    return {
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "reasoning_tokens": usage.reasoning_tokens,
        "cache_hit_tokens": usage.cache_hit_tokens,
    }


def _format_continuation_message(
    pending: dict[str, Any], response: dict[str, Any]
) -> str:
    kind = pending.get("kind") or "interaction"
    payload = pending.get("payload") or {}
    if kind == "approval":
        approved = bool(response.get("approved", False))
        tool_name = payload.get("tool_name") or "工具"
        reason = response.get("reason") or ""
        verdict = "同意执行" if approved else f"拒绝执行（{reason or '用户取消'}）"
        return f"[交互续跑] 用户对之前的审批请求（{tool_name}）作出决定：{verdict}。请继续推进任务。"
    answer = response.get("answer")
    if answer is None:
        answer = json.dumps(response, ensure_ascii=False)
    question = payload.get("question") or ""
    return f"[交互续跑] 针对此前问题「{question}」，用户回复：{answer}。请继续推进任务。"


class AgentRunner:
    """Schedules and executes Agent turns through ``AgentRunHub``."""

    def __init__(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession] | None = None,
        file_store: AgentFileStore | None = None,
        hub: AgentRunHub | None = None,
        publisher: EventPublisher | None = None,
        provider_resolver: ProviderResolver | None = None,
        workspace_dir: Path | None = None,
        max_steps: int = 25,
        timeout_seconds: float = 300.0,
        max_consecutive_errors: int = 4,
    ) -> None:
        self._session_factory = session_factory or async_session_factory
        self._file_store = file_store or get_agent_file_store()
        self._hub = hub or agent_hub
        self._publisher = publisher if publisher is not None else _default_publisher()
        self._provider_resolver = provider_resolver or default_provider_resolver
        self._workspace_dir = workspace_dir
        self._max_steps = max_steps
        self._timeout_seconds = timeout_seconds
        self._max_consecutive_errors = max_consecutive_errors

    @property
    def hub(self) -> AgentRunHub:
        return self._hub

    @property
    def file_store(self) -> AgentFileStore:
        return self._file_store

    async def _publish_agent_state(
        self,
        user_id: str,
        agent_id: str,
        *,
        state: AgentLiveState,
        has_unread: bool,
    ) -> None:
        try:
            await self._publisher.publish(
                [user_id],
                {
                    "type": "agent_state",
                    "agent_id": agent_id,
                    "state": state,
                    "has_unread": has_unread,
                },
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "agents.state_publish_failed",
                user_id=user_id,
                agent_id=agent_id,
                error=str(exc),
            )

    async def enqueue_turn(
        self,
        user_id: str,
        agent_id: str,
        content: str,
        *,
        source: str = "user",
        attachments: list[dict[str, Any]] | None = None,
    ) -> tuple[AgentMessage, int]:
        """Persist the incoming message and enqueue a serial FIFO turn for ``agent_id``."""
        async with self._session_factory() as session:
            svc = AgentService(
                session, file_store=self._file_store, publisher=self._publisher
            )
            agent = await svc.get_agent_or_404(user_id, agent_id)
            user_msg = await svc.messages.create(
                agent_id=agent.id,
                role="user",
                content=content,
                source=source,
                status="completed",
                attachments=attachments or [],
            )
            await svc.agents.touch_activity(agent.id, commit=True)

        async def _job() -> None:
            await self._execute_turn(user_id=user_id, agent_id=agent_id)

        depth = self._hub.enqueue(agent_id, _job)
        return user_msg, depth

    async def resend_turn(
        self,
        user_id: str,
        agent_id: str,
        message_id: str,
        *,
        mode: Literal["replace", "regenerate"] = "replace",
        content: str = "",
        attachments: list[dict[str, Any]] | None = None,
    ) -> tuple[str, int]:
        """编辑重发 / 重新生成：砍掉锚点之后的历史，再把这一轮重新排队。

        守卫按代码事实来：排队中的用户消息**已经落库**、job 还在内存队列里，此时截断
        会让那个 job 打到一段被删掉的历史上；``waiting_user`` 截断会连待答卡一起删掉。
        所以「运行中 / 有排队 / 有待答」一律拒绝，让用户先停或先答。

        返回 ``(用户消息 id, 被作废的后续消息条数)``。作废条数不含被替换的锚点本身——
        那是"被改写"，不是"被丢掉"。
        """
        self._guard_rewindable(agent_id)

        async with self._session_factory() as session:
            svc = AgentService(
                session, file_store=self._file_store, publisher=self._publisher
            )
            agent = await svc.get_agent_or_404(user_id, agent_id)
            anchor = await svc.messages.get_by_id(message_id)
            if anchor is None or anchor.agent_id != agent.id:
                raise NotFoundError("这条消息不存在")

            removed = 0
            if mode == "replace":
                if anchor.role != "user":
                    raise ValidationError("只能改用户消息；助手回复请用重新生成")
                text = content.strip()
                if not text and not attachments:
                    raise ValidationError("内容不能为空")
                removed = await svc.messages.delete_from(
                    agent.id, anchor.id, inclusive=True, commit=False
                )
                user_msg = await svc.messages.create(
                    agent_id=agent.id,
                    role="user",
                    content=text,
                    source=anchor.source or "user",
                    status="completed",
                    attachments=attachments or [],
                    commit=False,
                )
            else:
                if anchor.role != "assistant":
                    raise ValidationError("只能对助手回复重新生成")
                previous = await svc.messages.previous_user_message(agent.id, anchor.id)
                if previous is None:
                    raise ValidationError("这条回复之前没有用户消息")
                removed = await svc.messages.delete_from(
                    agent.id, anchor.id, inclusive=True, commit=False
                )
                user_msg = previous

            await svc.agents.touch_activity(agent.id, commit=False)
            await session.commit()
            user_msg_id = user_msg.id

        async def _job() -> None:
            await self._execute_turn(user_id=user_id, agent_id=agent_id)

        self._hub.enqueue(agent_id, _job)
        return user_msg_id, max(0, removed - 1)

    def _guard_rewindable(self, agent_id: str) -> None:
        if self._hub.get_state(agent_id) == "waiting_user":
            raise ConflictError("有一个等你回复的问题，先答完再改")
        if self._hub.queued_count(agent_id) > 0:
            raise ConflictError("还有排队中的指令，等它跑完再改")
        if self._hub.is_active(agent_id):
            raise ConflictError("这个 Agent 正在执行，先停止再改")

    async def _execute_turn(self, *, user_id: str, agent_id: str) -> None:
        turn_t0 = time.monotonic()

        # 1. Load agent, create in-flight assistant placeholder, assemble context & LLM
        async with self._session_factory() as session:
            svc = AgentService(
                session, file_store=self._file_store, publisher=self._publisher
            )
            agent = await svc.agents.get_by_id(agent_id, user_id=user_id)
            if agent is None:
                return
            assistant_msg = await svc.messages.create(
                agent_id=agent.id,
                role="assistant",
                content="",
                source="assistant",
                status="running",
            )
            assistant_msg_id = assistant_msg.id
            window = MASTER_HISTORY_WINDOW if agent.is_master else AGENT_HISTORY_WINDOW
            recent_rows = await svc.messages.list_recent_window(agent.id, limit=window + 1)
            history_rows = [m for m in recent_rows if m.id != assistant_msg_id][-window:]
            all_subordinates = (
                await svc.agents.list_active_non_master(user_id)
                if agent.is_master
                else []
            )
            initial_has_unread = agent.has_unread

        agent_cfg = self._file_store.read_agent_config(
            user_id, agent.id, is_master=agent.is_master
        )
        ws_dir = (
            self._workspace_dir
            if self._workspace_dir is not None
            else self._file_store.resolve_agent_workspace_dir(
                user_id, agent.id, is_master=agent.is_master
            )
        ).resolve()
        roster: list[Agent] = []
        inaccessible_agent_ids: list[str] = []
        for sub in all_subordinates:
            sub_cfg = self._file_store.read_agent_config(user_id, sub.id, is_master=False)
            if sub_cfg["master_accessible"]:
                roster.append(sub)
            else:
                inaccessible_agent_ids.append(sub.id)

        self._hub.begin_turn(agent_id, assistant_msg_id)
        await self._publish_agent_state(
            user_id, agent_id, state="running", has_unread=initial_has_unread
        )

        resolved_llm: ResolvedAgentLLM | None = None
        last_content = ""
        last_reasoning: str | None = None
        last_tool_steps: list[dict[str, Any]] = []

        try:
            disabled_groups: list[str] = list(agent_cfg["disabled_tools"])
            omitted_projections: list[str] = []
            mcp_servers: list[tuple[Any, list[dict[str, Any]]]] = []
            mcp_mode = str(agent_cfg["mcp_mode"])
            mcp_allowed_ids = set(agent_cfg["mcp_server_ids"])
            async with self._session_factory() as session:
                if self._provider_resolver is default_provider_resolver:
                    resolved_llm = await default_provider_resolver(
                        session, user_id, agent, file_store=self._file_store
                    )
                else:
                    resolved_llm = await self._provider_resolver(session, user_id, agent)
                try:
                    from agentcore.api.routes.envelope_switches import (
                        omitted_projections_for_user,
                    )

                    omitted_projections = await omitted_projections_for_user(session, user_id)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("agents.toolbox_prefs_fallback", user_id=user_id, error=str(exc))
                if mcp_mode != "none":
                    try:
                        from agentcore.mcp.servers import list_remote_tools

                        fetched_mcp = await asyncio.wait_for(
                            list_remote_tools(session, user_id), timeout=5.0
                        )
                        if mcp_mode == "selected":
                            mcp_servers = [
                                pair
                                for pair in fetched_mcp
                                if str(getattr(pair[0], "id", "")) in mcp_allowed_ids
                            ]
                        else:
                            mcp_servers = fetched_mcp
                    except Exception as exc:  # noqa: BLE001
                        logger.warning("agents.mcp_list_fallback", user_id=user_id, error=str(exc))

            system_prompt = build_agent_system_prompt(
                user_id=user_id,
                agent=agent,
                file_store=self._file_store,
                roster_agents=roster,
                live_states=self._hub.all_states(),
                workspace_dir=ws_dir.as_posix(),
                omitted_projections=omitted_projections,
                agent_config=agent_cfg,
            )
            history = history_messages_to_llm(history_rows)
            tools = build_agent_tools(
                user_id=user_id,
                agent=agent,
                session_factory=self._session_factory,
                file_store=self._file_store,
                hub=self._hub,
                enqueue_turn=self.enqueue_turn,
                publisher=self._publisher,
                workspace_dir=ws_dir,
                disabled_tool_groups=disabled_groups,
                mcp_servers=mcp_servers,
                allow_cross_agent_read=bool(agent_cfg["allow_cross_agent_read"]),
                inaccessible_agent_ids=inaccessible_agent_ids,
            )

            async def _on_event(event: dict[str, Any]) -> None:
                nonlocal last_content, last_reasoning
                etype = event.get("type")
                if etype == "content_delta":
                    last_content += str(event.get("delta") or "")
                elif etype == "reasoning_delta":
                    last_reasoning = (last_reasoning or "") + str(event.get("delta") or "")
                self._hub.publish(agent_id, event)

            async def _on_step_persist(
                content: str,
                reasoning: str | None,
                tool_steps: list[dict[str, Any]],
            ) -> None:
                nonlocal last_content, last_reasoning, last_tool_steps
                last_content = content
                last_reasoning = reasoning
                last_tool_steps = tool_steps
                async with self._session_factory() as s:
                    svc = AgentService(s, file_store=self._file_store, publisher=self._publisher)
                    await svc.messages.update_inflight(
                        assistant_msg_id,
                        content=content,
                        reasoning=reasoning,
                        tool_steps=tool_steps,
                    )

            async def _on_interaction(
                kind: Literal["ask_user", "approval"], payload: dict[str, Any]
            ) -> dict[str, Any]:
                interaction_id = new_id()
                pending = {
                    "interaction_id": interaction_id,
                    "kind": kind,
                    "payload": payload,
                }
                async with self._session_factory() as s:
                    svc = AgentService(s, file_store=self._file_store, publisher=self._publisher)
                    await svc.messages.update_inflight(
                        assistant_msg_id,
                        content=last_content,
                        reasoning=last_reasoning,
                        tool_steps=last_tool_steps,
                        status="waiting_user",
                        pending_interaction=pending,
                    )
                await self._publish_agent_state(
                    user_id, agent_id, state="waiting_user", has_unread=True
                )
                reply = await self._hub.suspend_for_interaction(
                    agent_id,
                    interaction_id=interaction_id,
                    kind=kind,
                    payload=payload,
                )
                async with self._session_factory() as s:
                    svc = AgentService(s, file_store=self._file_store, publisher=self._publisher)
                    await svc.messages.update_inflight(
                        assistant_msg_id,
                        status="running",
                        pending_interaction=None,
                    )
                await self._publish_agent_state(
                    user_id, agent_id, state="running", has_unread=initial_has_unread
                )
                return reply

            effective_max_steps = (
                int(agent_cfg["max_steps"])
                if isinstance(agent_cfg.get("max_steps"), int)
                else self._max_steps
            )
            result = await run_react_turn(
                provider=resolved_llm.provider,
                model=resolved_llm.model,
                system_prompt=system_prompt,
                history=history,
                tools=tools,
                on_event=_on_event,
                on_interaction=_on_interaction,
                on_step_persist=_on_step_persist,
                max_steps=effective_max_steps,
                timeout_seconds=self._timeout_seconds,
                max_consecutive_errors=self._max_consecutive_errors,
            )

            usage_dict = _usage_to_dict(result.usage)
            duration_ms = max(1, int((time.monotonic() - turn_t0) * 1000))
            mark_unread = not self._hub.has_subscribers(agent_id)
            async with self._session_factory() as s:
                svc = AgentService(s, file_store=self._file_store, publisher=self._publisher)
                await svc.messages.update_inflight(
                    assistant_msg_id,
                    content=result.content,
                    reasoning=result.reasoning,
                    tool_steps=result.tool_steps,
                    status="completed",
                    pending_interaction=None,
                    usage=usage_dict,
                )
                await svc.agents.touch_activity(agent_id, commit=False)
                if mark_unread:
                    await svc.agents.mark_unread(agent_id, commit=True)
                else:
                    await s.commit()

            # Best-effort cost ledger write so「更多 → 用量」shows real Agent spend & tokens
            if result.usage.input_tokens > 0 or result.usage.output_tokens > 0:
                await self._record_turn_cost(
                    user_id=user_id,
                    agent=agent,
                    message_id=assistant_msg_id,
                    resolved_llm=resolved_llm,
                    usage=result.usage,
                    duration_ms=duration_ms,
                )

            await self._publish_agent_state(
                user_id, agent_id, state="idle", has_unread=mark_unread
            )
            self._hub.finish_turn(
                agent_id,
                {
                    "type": "turn_end",
                    "message_id": assistant_msg_id,
                    "status": "completed",
                    "stopped_reason": result.stopped_reason,
                    "usage": usage_dict,
                },
            )

        except asyncio.CancelledError:
            async with self._session_factory() as s:
                svc = AgentService(s, file_store=self._file_store, publisher=self._publisher)
                await svc.messages.update_inflight(
                    assistant_msg_id,
                    content=last_content,
                    reasoning=last_reasoning,
                    tool_steps=last_tool_steps,
                    status="interrupted",
                    pending_interaction=None,
                )
            await self._publish_agent_state(
                user_id, agent_id, state="idle", has_unread=initial_has_unread
            )
            self._hub.finish_turn(
                agent_id,
                {
                    "type": "turn_end",
                    "message_id": assistant_msg_id,
                    "status": "interrupted",
                },
            )
            raise

        except Exception as exc:  # noqa: BLE001
            logger.error(
                "agents.turn_failed",
                user_id=user_id,
                agent_id=agent_id,
                message_id=assistant_msg_id,
                error=str(exc),
            )
            err_msg = str(exc) or exc.__class__.__name__
            persisted_content = last_content or f"执行失败：{err_msg}"
            async with self._session_factory() as s:
                svc = AgentService(s, file_store=self._file_store, publisher=self._publisher)
                await svc.messages.update_inflight(
                    assistant_msg_id,
                    content=persisted_content,
                    reasoning=last_reasoning,
                    tool_steps=last_tool_steps,
                    status="error",
                    pending_interaction=None,
                )
            await self._publish_agent_state(
                user_id, agent_id, state="idle", has_unread=True
            )
            self._hub.finish_turn(
                agent_id,
                {
                    "type": "error",
                    "message_id": assistant_msg_id,
                    "message": err_msg,
                },
            )

        finally:
            if resolved_llm is not None and resolved_llm.owns_provider:
                close_fn = getattr(resolved_llm.provider, "close", None)
                if callable(close_fn):
                    try:
                        await close_fn()
                    except Exception:  # noqa: BLE001
                        pass
            if self._hub.get_state(agent_id) != "idle":
                self._hub.finish_turn(agent_id)

    async def _record_turn_cost(
        self,
        *,
        user_id: str,
        agent: Agent,
        message_id: str,
        resolved_llm: ResolvedAgentLLM,
        usage: TokenUsage,
        duration_ms: int,
    ) -> None:
        """Persist turn usage into ``cost_calls`` so the Usage dashboard stays live."""
        try:
            from agentcore.costing import ROLE_CAPTAIN, ROLE_MEMBER
            from agentcore.db.repositories import CostEventRepository
            from agentcore.llm.pricing import calculate_cost

            cost = calculate_cost(
                resolved_llm.model,
                usage,
                credential_source=resolved_llm.credential_source,
            )
            call_row = {
                "call_id": f"agent_turn_{message_id}",
                "run_id": message_id,
                "role": ROLE_CAPTAIN if agent.is_master else ROLE_MEMBER,
                "persona": agent.name[:64] if agent.name else None,
                "model": resolved_llm.model,
                "tokens": {
                    "input": usage.input_tokens,
                    "output": usage.output_tokens,
                    "reasoning": usage.reasoning_tokens,
                    "cache_hit": usage.cache_hit_tokens,
                    "cache_miss": max(
                        usage.input_tokens - usage.cache_hit_tokens,
                        usage.cache_miss_tokens,
                    ),
                    "last_prompt": usage.last_prompt_tokens or usage.input_tokens,
                },
                "cost": {
                    "input": cost.input,
                    "cached": cost.cached,
                    "output": cost.output,
                    "total": cost.total,
                    "pricing_source": cost.pricing_source,
                    "credential_source": cost.credential_source,
                },
                "cost_total_nano": cost.total,
                "currency": cost.currency,
                "duration_ms": duration_ms,
                "platform_credential_id": resolved_llm.platform_credential_id,
            }
            async with self._session_factory() as s:
                await CostEventRepository(s).record_calls(
                    user_id=user_id,
                    agent_id=agent.id,
                    message_id=message_id,
                    calls=[call_row],
                )
        except Exception as exc:  # noqa: BLE001
            logger.warning(
                "agents.cost_record_failed",
                user_id=user_id,
                agent_id=agent.id,
                message_id=message_id,
                error=str(exc),
            )

    async def resolve_interaction(
        self,
        user_id: str,
        agent_id: str,
        interaction_id: str,
        response: dict[str, Any],
    ) -> dict[str, Any]:
        """Wake a live ``waiting_user`` turn, or enqueue a continuation turn post-restart."""
        async with self._session_factory() as session:
            svc = AgentService(
                session, file_store=self._file_store, publisher=self._publisher
            )
            await svc.get_agent_or_404(user_id, agent_id)

        if self._hub.resolve_interaction(agent_id, interaction_id, response):
            return {"mode": "resumed", "interaction_id": interaction_id}

        # Post-restart fallback: locate persisted waiting_user row and enqueue continuation turn
        pending_payload: dict[str, Any] | None = None
        async with self._session_factory() as session:
            svc = AgentService(
                session, file_store=self._file_store, publisher=self._publisher
            )
            recent = await svc.messages.list_for_agent(agent_id, limit=50)
            target_msg: AgentMessage | None = None
            for msg in reversed(recent):
                pi = msg.pending_interaction
                if (
                    msg.status == "waiting_user"
                    and isinstance(pi, dict)
                    and pi.get("interaction_id") == interaction_id
                ):
                    target_msg = msg
                    pending_payload = dict(pi)
                    break
            if target_msg is None or pending_payload is None:
                raise NotFoundError("待处理交互不存在或已失效")
            await svc.messages.update_inflight(
                target_msg.id,
                status="completed",
                pending_interaction=None,
            )

        continuation = _format_continuation_message(pending_payload, response)
        msg, queued = await self.enqueue_turn(
            user_id, agent_id, continuation, source="user"
        )
        return {
            "mode": "continued",
            "interaction_id": interaction_id,
            "message_id": msg.id,
            "queued": queued,
        }


agent_runner = AgentRunner()


async def enqueue_agent_turn(
    user_id: str,
    agent_id: str,
    content: str,
    *,
    source: str = "user",
    attachments: list[dict[str, Any]] | None = None,
) -> tuple[AgentMessage, int]:
    """Unified single entrypoint for all turn triggers (user, master, future schedule/event)."""
    return await agent_runner.enqueue_turn(
        user_id, agent_id, content, source=source, attachments=attachments
    )
