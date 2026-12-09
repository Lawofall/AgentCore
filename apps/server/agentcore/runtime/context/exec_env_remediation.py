"""Honest remediation copy when the execution class is withheld."""

from __future__ import annotations

from typing import Any, Literal

RemediationKind = Literal[
    "delivery_action",
    "capability_run",
    "capability_office",
]


def _is_local_backend(backend: Any) -> bool:
    return getattr(backend, "location", None) == "local"


def cloud_sandbox_failure_hint() -> str | None:
    """Short operator-facing reason from the boot probe, if any."""
    try:
        from agentcore.tools.sandbox.cloud_health import cloud_sandbox_health_failure
    except ImportError:  # pragma: no cover
        return None
    failure = cloud_sandbox_health_failure()
    if not failure:
        return None
    reason, detail = failure
    if detail:
        return f"{reason}（{detail}）"
    return reason


def _sidecar_engine() -> bool:
    try:
        from agentcore.sidecar.server_pkg.core import is_sidecar_process
    except ImportError:
        return False
    return is_sidecar_process()


def exec_env_remediation_zh(
    *,
    backend: Any,
    kind: RemediationKind,
) -> str:
    """User/agent-facing remediation for a missing execution class."""
    local = _is_local_backend(backend)
    failure = cloud_sandbox_failure_hint()
    failure_clause = f"（探测：{failure}）" if failure else ""

    if kind == "delivery_action":
        if local:
            return (
                "本回合执行环境未装配：请在本机授权命令执行后再跑验证，"
                "或改用云协作（命令面板「云上做完再写入」）后重试。"
            )
        if _sidecar_engine():
            return (
                "当前是本机传统回合坐到了云文件夹：云端隔离执行只在云协作回合可用，"
                "不会在这台电脑上假装起云沙箱。"
                "拷文件请用文件工具；要在云上跑代码请新开云协作对话。"
                "**不要**再引导「云上做完再写入」，也不要等本机沙箱恢复。"
            )
        return (
            "本回合已是云端会话，但云端执行沙箱未装配"
            f"{failure_clause}——**不要**再引导「云上做完再写入」。"
        )

    if kind == "capability_office":
        docx_clause = (
            "【注意·别扩大缺口】`.docx` / `.pdf` **不在**本缺口内："
            "成篇 `.md` 即收口，与执行沙箱无关；"
            "【禁止】把 Word/PDF 一并说成本回合做不到；"
            "【禁止】用 run / reportlab / python-docx 转换。"
        )
        if local:
            return (
                "[能力提示] 本回合执行环境未装配（无 run），"
                "需执行才能生成的 Office 目标（.pptx/.xlsx 等）无法在本回合生成。"
                f"{docx_clause}"
                "【禁止】再声称本回合工具表已有 run；"
                "请立即发 ask_user 卡说明缺口，并**推荐**引导命令面板「云上做完再写入」"
                "或诚实收口并标缺口（脚本仅备本机运行，目标 Office 文件未生成）。"
            )
        if _sidecar_engine():
            return (
                "[能力提示] 本机传统回合坐到了云文件夹，执行环境未装配（无 run），"
                "需执行才能生成的 Office 目标（.pptx/.xlsx 等）无法在本回合生成。"
                f"{docx_clause}"
                "【禁止】再引导「云上做完再写入」；【禁止】声称本机沙箱马上会好。"
                "请立即发 ask_user：拷文件用文件工具，要跑代码请新开云协作对话，"
                "或诚实收口标缺口。"
            )
        return (
            "[能力提示] 本回合已是云端会话，执行环境未装配"
            f"{failure_clause}（无 run），"
            "需执行才能生成的 Office 目标（.pptx/.xlsx 等）无法在本回合生成。"
            f"{docx_clause}"
            "【禁止】再引导「云上做完再写入」。诚实收口并标缺口。"
        )

    # capability_run
    if local:
        return (
            "[能力提示] 本回合执行环境未装配（无 run）："
            "只能写脚本 / 文件，无法真正运行或生成需执行才能产出的产物。"
            "收尾时请如实标缺口，或 ask_user 并**推荐**命令面板「云上做完再写入」。"
        )
    if _sidecar_engine():
        return (
            "[能力提示] 本机传统回合坐到了云文件夹，执行环境未装配（无 run）："
            "只能写脚本 / 文件，无法真正运行。"
            "【禁止】再引导「云上做完再写入」。"
            "拷文件请用文件工具；要跑代码请新开云协作对话。收尾如实标缺口。"
        )
    return (
        "[能力提示] 本回合已是云端会话，执行沙箱未装配"
        f"{failure_clause}（无 run）："
        "只能写脚本 / 文件，无法真正运行或生成需执行才能产出的产物。"
        "【禁止】再引导「云上做完再写入」。收尾如实标缺口。"
    )
