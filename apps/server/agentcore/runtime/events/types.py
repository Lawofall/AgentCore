"""SSE event type definitions and the SSEEvent dataclass."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Any, Literal

# L3 团队浏览器 M1 直播通道状态（`browser_live_status`）——single source shared by the
# factory (browser.py) and the wire model (payloads/browser.py), kept here in the
# dependency-light types module so neither has to import the payloads package.
BrowserLiveState = Literal["started", "no_session", "session_closed"]


class EventType(StrEnum):
    MESSAGE_START = "message_start"
    CONTENT_DELTA = "content_delta"
    CONTENT_RESET = "content_reset"
    REASONING_DELTA = "reasoning_delta"
    TOOL_PROGRESS = "tool_progress"
    TOOL_USE_START = "tool_use_start"
    # 工具执行阶段进度（联网搜索前端展示优化）: a running tool reports a coarse EXECUTION phase
    # between tool_use_start and tool_use_end — distinct from TOOL_PROGRESS (which means the
    # LLM is still streaming the call's ARGUMENTS). web_search emits querying/queued/fallback
    # so the waiting UI shows a live, honest state instead of a dead spinner. Transport-only
    # liveliness (like TOOL_PROGRESS): never journaled, never in the process timeline / judge
    # state — a reloaded turn's tools are already done, so it only rides the live stream.
    TOOL_USE_PROGRESS = "tool_use_progress"
    TOOL_USE_END = "tool_use_end"
    MESSAGE_END = "message_end"
    # CEO 窗口占用：每轮模型调用的 usage 返回后推最近一次 prompt。
    # EPHEMERAL——reload 读落盘水位；llm_call 事实已有每轮 usage，这里不进 journal。
    WINDOW_PROMPT = "window_prompt"
    ERROR = "error"
    TITLE_GENERATED = "title_generated"
    TURN_SAVED = "turn_saved"
    CITATIONS = "citations"
    # 引用即出处：独立 turn 级台账通道（对称辩论 O1；不占 citations_event）。
    # DERIVED → Message.evidence_ledger；payload 可带 delta / entries + cited_ids（P2 投影权威）。
    EVIDENCE_LEDGER = "evidence_ledger"
    APPROVAL_REQUIRED = "approval_required"
    APPROVAL_RESOLVED = "approval_resolved"
    CHECKPOINT_REQUIRED = "checkpoint_required"
    CHECKPOINT_RESOLVED = "checkpoint_resolved"
    WORKSPACE_OP_REQUIRED = "workspace_op_required"
    # External directory mount: transport-only client-tool — desktop mints a
    # session root (computer/full silent; folder/read may confirm). NOT journaled.
    EXTERNAL_MOUNT_REQUIRED = "external_mount_required"
    # Host 第三能力面 P0: transport-only client-tool — desktop fulfils host_* ops
    # (ping / info / audio_devices / open_settings) via backfill. NOT journaled.
    HOST_OP_REQUIRED = "host_op_required"
    # 本机 MCP Client: transport-only client-tool — desktop stdio MCP list/call
    # via backfill (never cloud→127.0.0.1). NOT journaled.
    MCP_OP_REQUIRED = "mcp_op_required"
    # 裸聊写盘自动建文件夹（双模式工作区 §5.4 裸聊行）：运行时按话题起名建好云文件夹。
    # DURABLE（落 journal）；对话内不再渲染落点条。告知 ≠ 审批——不挂起回合。
    # 仅首次建成发一次，跨回合复用同一张桌时不再发。
    AUTO_FOLDER_CREATED = "auto_folder_created"
    RUN_CONTEXT = "run_context"
    # 同 folder 写锁短等（决策④ / A′）：争用 workspace_lock 即将阻塞 → waiting=true；
    # acquire 后 waiting=false。EPHEMERAL——桌面禁空「Thinking…」冒充；无争用不发射
    # （不得静默等锁）。与同对话 FIFO turn_queued 正交。
    WORKSPACE_LOCK_WAIT = "workspace_lock_wait"
    # 云桌开通短等：绑定当前 server root 时 ``ensure_workspace_desk`` 即将阻塞 → waiting=true；
    # 开通结束（成功或失败）waiting=false。EPHEMERAL——空气泡「正在准备云端环境」，
    # 禁空 Thinking… 冒充开机。缺桌仍不装配 run（诚实失败，不冒充测过代码）。
    DESK_PROVISION_WAIT = "desk_provision_wait"
    # 运行中用户插话（经典 steer）：POST …/messages delivery=steer 时注入；
    # status 同 interjection_id 保最新：received→injected（终态）|queued|failed。
    # DURABLE——落 journal，刷新可回看；injected = 内容真正进模型上下文。
    USER_INTERJECTION = "user_interjection"
    # 同对话 FIFO 排队（D9 · 发送即有流）：in-flight 时 POST …/messages 立即在响应 SSE 上
    # 发射；队列 drain 启动该回合后**同一连接**续流。EPHEMERAL——传输态排队提示，不落 journal。
    TURN_QUEUED = "turn_queued"
    # 同对话 FIFO 出队开跑（D9）：pop_next 之后、stream_chat 之前，作为新回合 EventSink 首帧
    #（先于 message_start）。已经拿到该帧的连接提前插入同一用户行。入场权威是段首
    # message_start 点名（仅这次开跑复用已落库用户行时）；裸 message_start 不得清条。
    # EPHEMERAL——不落 journal；reload 靠 REST。
    TURN_QUEUE_STARTED = "turn_queue_started"
    # 同对话排队项取消（同对话再发 P0）：POST …/queued-turns/{queue_id}/cancel 成功后发射；
    # 多端清 UI。EPHEMERAL——不落 journal。
    TURN_QUEUE_CANCELLED = "turn_queue_cancelled"
    # 冷 resume × live（deferred）：点继续时槽仍 busy → settlement 预写后同连接先发本帧，
    # 槽空后再 claim + 续跑。busy_reason=wrap_up|live_turn。EPHEMERAL——对齐 turn_queued。
    RESUME_DEFERRED = "resume_deferred"
    # 冷 resume 幂等成功：帧已被那次续跑消费（turn_journal 里已有 settlement 事实）→ 本次
    # 「继续」不再 404，先发本帧告知谁的决策 / 何时 / 回合当前状态；续跑仍在跑则同连接续流。
    # EPHEMERAL——传输态，对齐 resume_deferred（settlement 事实本身在 journal，不重复落盘）。
    RESUME_SETTLED = "resume_settled"
    # 提问确认交互统一：热路 pending 交互失效（假卡消灭）。payload={interaction_id, kind}。
    INTERACTION_ORPHANED = "interaction_orphaned"
    # BYOK soft gate (开放主流AI模型接入 §4.5): preflight hint when probe says the
    # user's model may lack tool calling. DURABLE（P2）——落 journal；runs 投影 → 横幅。
    TURN_WARNING = "turn_warning"
    # 浏览器直播 (内置浏览器与Agent浏览器提案.md · D13–D14): live screencast
    # frames + coarse status ride a per-conversation SSE bypass (GET …/browser/live), NOT the
    # turn journal. Both EPHEMERAL (disposition.py) — base64 jpeg frames + status never persist.
    BROWSER_LIVE_FRAME = "browser_live_frame"
    BROWSER_LIVE_STATUS = "browser_live_status"


LIVE_EVENT_TYPE_VALUES: frozenset[str] = frozenset(member.value for member in EventType)


def is_live_event_type(value: object) -> bool:
    """True when ``value`` is a current :class:`EventType` wire name.

    Journal / recording / fold skip anything else (old chats, unknown names)
    instead of keeping a named tombstone table.
    """
    return isinstance(value, str) and value in LIVE_EVENT_TYPE_VALUES


class FinishReason(StrEnum):
    """How ``message_end`` closed the stream. 查询入口 → ``runtime.terminal``."""

    END_TURN = "end_turn"
    MAX_ROUNDS = "max_rounds"
    DEGRADED = "degraded"
    UNPRODUCTIVE = "unproductive"
    ERROR = "error"
    CANCELLED = "cancelled"
    # Crash / sweeper / found-dead salvage of a mid-flight turn
    # (流式回复持久化 §3.4): stream_state → incomplete + turn_end(interrupted).
    INTERRUPTED = "interrupted"
    # 挂起即收口 (②): the turn ended NOT because it finished, but because it hit a durable
    # checkpoint (ask_user blocking) and finalized in place — its frame +
    # journal are persisted and it awaits ``POST .../resume``. Distinct from END_TURN (the
    # turn is NOT done) and CANCELLED (no error / no abort): the client renders the stream's
    # close as the single resume card.
    PAUSED = "paused"


@dataclass
class SSEEvent:
    """A single event to be sent over the SSE stream."""

    type: EventType
    payload: dict[str, Any] = field(default_factory=dict)
    timestamp: str = ""
    # Journal seq for DURABLE facts (SSE ``id:`` line). Set after the persist barrier
    # resolves — never part of the JSON envelope. EPHEMERAL / delta events leave this None.
    seq: int | None = None

    def __post_init__(self):
        if not self.timestamp:
            self.timestamp = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
