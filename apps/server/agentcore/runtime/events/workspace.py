"""Workspace SSE event factories."""

from __future__ import annotations

from typing import Any

from agentcore.runtime.events.types import EventType, SSEEvent


def workspace_op_required(
    *,
    request_id: str,
    conversation_id: str,
    root_id: str,
    op: str,
    args: dict[str, Any],
    timeout_ms: int | None = None,
) -> SSEEvent:
    payload: dict[str, Any] = {
        "request_id": request_id,
        "conversation_id": conversation_id,
        "root_id": root_id,
        "op": op,
        "args": args,
    }
    if timeout_ms is not None:
        payload["timeout_ms"] = int(timeout_ms)
    return SSEEvent(
        type=EventType.WORKSPACE_OP_REQUIRED,
        payload=payload,
    )


def auto_folder_created(*, folder_id: str, name: str) -> SSEEvent:
    """裸聊写盘自动建好云文件夹（双模式工作区 §5.4 裸聊行）。

    只在真正建成那一次发射：跨回合复用同一张桌、或并发回合抢输后改用赢家的桌，都不再
    重复发。不是审批——回合照跑，客户端不得据此挂起；对话内也不再画落点条。
    """
    return SSEEvent(
        type=EventType.AUTO_FOLDER_CREATED,
        payload={"folder_id": folder_id, "name": name},
    )
