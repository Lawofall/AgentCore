"""User-interaction SSE payload wire models (factories: ``runtime/events/interaction.py``).

Decision enums are reused from their runtime owners (``runtime/approvals.py`` /
``runtime/checkpoints.py``) so the wire contract and the gate logic share one source.
"""

from __future__ import annotations

from typing import Any, Literal

from agentcore.runtime.approvals import ApprovalDecision
from agentcore.runtime.checkpoints import AskCheckpointIntent, CheckpointDecision
from agentcore.runtime.events.payloads._base import WirePayload, absent


class ApprovalRequiredPayload(WirePayload):
    approval_id: str
    conversation_id: str
    tool_call_id: str
    tool_name: str
    arguments: dict[str, Any]


class ApprovalResolvedPayload(WirePayload):
    approval_id: str
    tool_call_id: str
    decision: ApprovalDecision


class AskOption(WirePayload):
    """One selectable answer to a choice AskQuestion. `label` is both the displayed text
    and the value composed back into the answer. Tendency lives in the name
    (``（推荐）`` / ``(recommended)``), not a separate flag; the card does not pre-select.
    `action` marks an option that the desktop client fulfils with a
    native client action instead of a plain text answer (unknown/absent → plain option):
    `open_local_project` / `register_local_project` / `bind_local_folder` are
    **本机传统** wire enums（桌面默认同通道；云协作是选项：「云上做完再写入」/「从 Git 克隆」；
    ≠离线；
    网页/手机无本机盘；新开云文件夹走「我的文件」）。
    ``review_kind`` / ``body`` / ``slug`` / ``section`` remain on the wire for
    historical events."""

    label: str
    detail: str | None = absent()
    action: (
        Literal[
            "open_local_project",
            "register_local_project",
            "bind_local_folder",
        ]
        | None
    ) = absent()
    review_kind: (
        Literal["preference", "profile", "topic", "rule", "doc"] | None
    ) = absent()
    body: str | None = absent()
    slug: str | None = absent()
    section: str | None = absent()


class AskQuestion(WirePayload):
    """One ask_user / escalate card question.

    ``default`` remains parseable on leftover frames / journals. New events omit
    it; clients must not treat it as tendency or pre-select. Tendency is
    option-name markup (``（推荐）`` / ``(recommended)``).
    """

    id: str
    prompt: str
    kind: Literal["choice", "text"]
    options: list[AskOption]
    multiple: bool
    default: str | None = absent()


class CheckpointRequiredPayload(WirePayload):
    """The CEO paused the turn on an ask_user checkpoint (blocking)."""

    checkpoint_id: str
    conversation_id: str
    question: str
    questions: list[AskQuestion]
    intent: AskCheckpointIntent | None = absent(ts_type="CheckpointIntent")


class CheckpointResolvedPayload(WirePayload):
    checkpoint_id: str
    decision: CheckpointDecision
    note: str
    selected: list[str] | None = absent()


class InteractionOrphanedPayload(WirePayload):
    """pending 交互失效（假卡消灭）。热路 kind。"""

    interaction_id: str
    kind: Literal["approval"]
    reason: str | None = absent(
        "可选失效原因；缺省不传，旧客户端忽略。"
    )
