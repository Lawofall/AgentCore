"""MLR 宿主助手：从 journal ``run_plan`` 事实里认出 multi_agent 图的汇总员 run。

纯函数、无副作用。只读条目，不写库、不看运行态。
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

_SYNTHESIZER_ID = "synthesizer"
# DAG 铸造：raw id ``synthesizer`` → ``{del_<uuid>|add_<uuid>}_synthesizer``。
_SYNTHESIZER_SUFFIX = "_synthesizer"


def is_mlr_synthesizer_id(run_id: str | None, agent_id: str | None = None) -> bool:
    """True when id/agent_id is the MLR synthesizer (raw or DAG-namespaced)."""
    for raw in (run_id, agent_id):
        text = (raw or "").strip()
        if text == _SYNTHESIZER_ID or text.endswith(_SYNTHESIZER_SUFFIX):
            return True
    return False


def next_act_id(entries: Sequence[Mapping[str, Any]] | None) -> str:
    """Host journal 已有幕序号的下一幕（缺省从 act-1 起算 → act-2）。"""
    max_n = 1
    if not entries:
        return "act-2"
    for entry in entries:
        kind = str(entry.get("kind") or entry.get("type") or "")
        if kind != "run_plan":
            continue
        payload = entry.get("payload")
        if not isinstance(payload, Mapping):
            continue
        act = payload.get("act")
        if not isinstance(act, Mapping):
            continue
        raw = str(act.get("act_id") or "").strip()
        if not raw.startswith("act-"):
            continue
        try:
            max_n = max(max_n, int(raw[4:]))
        except ValueError:
            continue
    return f"act-{max_n + 1}"


def synthesizer_run_id(entries: Sequence[Mapping[str, Any]] | None) -> str | None:
    """Locate the MLR synthesizer run id from host ``run_plan`` facts (last wins).

    Matches raw ``synthesizer`` **and** DAG-namespaced ``{prefix}_synthesizer``
    (builder namespaces declared ids as ``{del_<uuid>}_{raw}``).
    """
    if not entries:
        return None
    found: str | None = None
    for entry in entries:
        kind = str(entry.get("kind") or entry.get("type") or "")
        if kind != "run_plan":
            continue
        payload = entry.get("payload")
        if not isinstance(payload, Mapping):
            continue
        if str(payload.get("plan_type") or "") != "multi_agent":
            continue
        for run in payload.get("runs") or []:
            if not isinstance(run, Mapping):
                continue
            rid = str(run.get("id") or "").strip()
            aid = str(run.get("agent_id") or "").strip()
            if is_mlr_synthesizer_id(rid, aid):
                found = rid or aid
    return found


def synthesizer_completed(
    entries: Sequence[Mapping[str, Any]] | None, run_id: str
) -> bool:
    """True when ``run_id`` has a successful ``run_completed`` (not failed)."""
    if not entries or not run_id:
        return False
    ok = False
    for entry in entries:
        kind = str(entry.get("kind") or entry.get("type") or "")
        payload = entry.get("payload")
        if not isinstance(payload, Mapping):
            continue
        rid = str(payload.get("run_id") or "").strip()
        if rid != run_id:
            continue
        if kind == "run_failed":
            return False
        if kind == "run_completed":
            ok = True
    return ok
