"""事件持久化处置的单一权威源（处置单一源 / 持久化优化 A+）。

每个 :class:`~agentcore.runtime.events.types.EventType` 必须在 :data:`EVENT_DISPOSITION`
里有且仅有一条处置声明，三选一：

- ``DURABLE``   —— 落 ``turn_journal``（事实源），reload 由 journal fold 重放。
  :data:`DURABLE_EVENT_TYPES` 即由此**派生**（取所有 DURABLE），
  ``journal_config._JOURNAL_EVENT_TYPES`` 复用它，不再手维护第二份清单。
- ``DERIVED``   —— 信息经**专用列 / 其它投影**持久化（非 journal allow-list），reload 时重建
  （如 content_delta→Message.content、title_generated→Conversation.title）。
- ``EPHEMERAL`` —— **有意不持久化**，reload 后按设计丢失（传输控制帧 / 进度心跳 /
  客户端工具请求 / 进程内交互态）。这不是「漏」，而是被显式记录的取舍。

**为什么要这张表**：历史上「哪些事件落库」散落在 allow-list（``_JOURNAL_EVENT_TYPES``）+
各投影列 + 前端 fold 的 default 分支里，新增事件极易**静默遗漏**（不声明处置也能编译通过、
也能上线，只是重载后内容凭空消失）。本表把处置收敛到一处，并由
``tests/test_event_disposition.py`` 的两道门禁守护：

1. **穷尽门禁**：``set(EventType) == set(EVENT_DISPOSITION)`` —— 新增事件不声明处置即 CI 红。
2. **DURABLE 覆盖门禁**：每个 DURABLE 必须被某条 conformance 向量覆盖，或在测试的
   ``DURABLE_VECTOR_WAIVERS`` 里显式豁免（带理由）—— 挡住「落库但从没测过重放」。

改动本表前请先读本 docstring；调整某事件处置时，同步更新其对应的落库列 / 投影 / 前端 fold。
"""

from __future__ import annotations

from enum import StrEnum

from agentcore.runtime.events.types import EventType


class Disposition(StrEnum):
    """一个事件相对于「回合重载」的持久化归属。"""

    DURABLE = "durable"
    DERIVED = "derived"
    EPHEMERAL = "ephemeral"


# EventType → (处置, 一行理由)。穷尽覆盖全部 EventType（由测试强制）。
EVENT_DISPOSITION: dict[EventType, tuple[Disposition, str]] = {
    # ---- DURABLE：落 turn_journal，reload 由 fold 重放（= 现 _JOURNAL_EVENT_TYPES） ----
    EventType.RUN_CONTEXT: (Disposition.DURABLE, "回合开场上下文——重放收到的上下文"),
    EventType.TOOL_USE_START: (Disposition.DURABLE, "工具调用开始——重放工具时间线条目"),
    EventType.TOOL_USE_END: (Disposition.DURABLE, "工具调用结束（结果）——重放工具结果"),
    EventType.CHECKPOINT_REQUIRED: (Disposition.DURABLE, "检查点挂起（耐久帧）——reload 重现待裁决卡"),
    EventType.CHECKPOINT_RESOLVED: (Disposition.DURABLE, "检查点已裁决——重放裁决结果"),
    EventType.APPROVAL_REQUIRED: (
        Disposition.DURABLE,
        "审批门挂起——reload 重现待答卡（提问确认交互统一 P1）",
    ),
    EventType.APPROVAL_RESOLVED: (
        Disposition.DURABLE,
        "审批门裁决——reload 重放已答态（提问确认交互统一 P1）",
    ),
    EventType.INTERACTION_ORPHANED: (
        Disposition.DURABLE,
        "热路交互失效——reload 翻「已失效」不可点态（提问确认交互统一 P1）",
    ),
    EventType.TURN_WARNING: (
        Disposition.DURABLE,
        "回合前软门禁提示——用户可见；runs 投影 → toMessage 重现横幅（P2）",
    ),
    EventType.AUTO_FOLDER_CREATED: (
        Disposition.DURABLE,
        "裸聊写盘自动建文件夹——DURABLE；对话内不再渲染落点条，文件夹进「我的文件」",
    ),
    EventType.USER_INTERJECTION: (
        Disposition.DURABLE,
        "运行中用户插话（经典 steer）——同 interjection_id 保最新 status"
        "（received→injected|queued|failed）；刷新可回看",
    ),
    EventType.TURN_QUEUED: (
        Disposition.EPHEMERAL,
        "同对话 FIFO 排队 ack（发送即有流）——传输态；drain 后同连接续流，reload 无需重放",
    ),
    EventType.TURN_QUEUE_STARTED: (
        Disposition.EPHEMERAL,
        "已拿到该帧的连接提前插入同一用户行；入场权威是段首点名的 message_start。reload 靠 REST",
    ),
    EventType.TURN_QUEUE_CANCELLED: (
        Disposition.EPHEMERAL,
        "同对话排队项取消 ack——传输态；多端清 UI，reload 无需重放",
    ),
    EventType.RESUME_DEFERRED: (
        Disposition.EPHEMERAL,
        "冷 resume × live deferred ack——传输态；槽空后同连接续跑，reload 无需重放",
    ),
    EventType.RESUME_SETTLED: (
        Disposition.EPHEMERAL,
        "冷 resume 幂等成功 ack（帧已被消费）——传输态；决策事实本身已在 journal，reload 无需重放",
    ),
    # ---- DERIVED：经专用列 / 其它投影持久化，reload 时重建（非 journal allow-list） ----
    EventType.CONTENT_DELTA: (Disposition.DERIVED, "正文流——最终态落 Message.content 列"),
    EventType.REASONING_DELTA: (Disposition.DERIVED, "思考流——最终态落 Message.reasoning_content 列"),
    EventType.CITATIONS: (Disposition.DERIVED, "联网来源——落 Message.citations 列"),
    EventType.EVIDENCE_LEDGER: (
        Disposition.DERIVED,
        "回合调研台账/检索痕迹——落 Message.evidence_ledger 列",
    ),
    EventType.MESSAGE_END: (
        Disposition.DERIVED,
        "收尾（token/finish/cost）——落 Message.usage + journal turn_end；cost 回写 Message.cost 列",
    ),
    EventType.ERROR: (
        Disposition.DERIVED,
        "回合错误——落 journal turn_end + usage.status=failed（不完整回合持久化）",
    ),
    EventType.TITLE_GENERATED: (Disposition.DERIVED, "回合后标题——回写 Conversation.title 列"),
    # ---- EPHEMERAL：有意不持久化，reload 后按设计丢失（显式取舍，非漏） ----
    EventType.MESSAGE_START: (Disposition.EPHEMERAL, "回合起始控制帧——reload 即已开始，无需重放"),
    EventType.CONTENT_RESET: (Disposition.EPHEMERAL, "流内纠正（丢弃已流内容重来）——重载以最终列为准"),
    EventType.TURN_SAVED: (Disposition.EPHEMERAL, "落库确认控制帧——reload 本身即已保存态"),
    EventType.TOOL_PROGRESS: (Disposition.EPHEMERAL, "工具参数流式心跳——传输态，工具已完成"),
    EventType.TOOL_USE_PROGRESS: (Disposition.EPHEMERAL, "工具执行阶段心跳——传输态，工具已完成"),
    EventType.WINDOW_PROMPT: (
        Disposition.EPHEMERAL,
        "窗口占用——每轮模型调用 usage 返回后的最近一次 prompt；reload 读落盘水位",
    ),
    EventType.WORKSPACE_LOCK_WAIT: (
        Disposition.EPHEMERAL,
        "同 folder 写锁短等——传输态；waiting 进出；不得静默等锁，reload 无需重放",
    ),
    EventType.DESK_PROVISION_WAIT: (
        Disposition.EPHEMERAL,
        "云桌开通短等——传输态；waiting 进出；空气泡准备云端环境，reload 无需重放",
    ),
    EventType.WORKSPACE_OP_REQUIRED: (Disposition.EPHEMERAL, "客户端工具请求（请求/响应交换，非回合内容）"),
    EventType.EXTERNAL_MOUNT_REQUIRED: (
        Disposition.EPHEMERAL,
        "区外目录挂载客户端工具请求（只读静默 / 写确认；非回合内容）",
    ),
    EventType.MCP_OP_REQUIRED: (
        Disposition.EPHEMERAL,
        "本机 MCP Client 工具请求（stdio 回填，请求/响应交换，非回合内容）",
    ),
    EventType.HOST_OP_REQUIRED: (
        Disposition.EPHEMERAL,
        "本机 Host 客户端工具请求（非回合内容）",
    ),
    EventType.BROWSER_LIVE_FRAME: (
        Disposition.EPHEMERAL,
        "浏览器直播帧（base64 jpeg）——D13 旁路 SSE 通道推送，永不落 journal/history",
    ),
    EventType.BROWSER_LIVE_STATUS: (
        Disposition.EPHEMERAL,
        "浏览器直播状态（started/no_session/session_closed）——D13 旁路 SSE，永不落 journal",
    ),
}


DURABLE_EVENT_TYPES: frozenset[EventType] = frozenset(
    event for event, (disposition, _reason) in EVENT_DISPOSITION.items()
    if disposition is Disposition.DURABLE
)
"""所有 DURABLE 事件——``_JOURNAL_EVENT_TYPES`` 的单一来源。"""
