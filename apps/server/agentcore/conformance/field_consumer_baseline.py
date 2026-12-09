"""Baseline exemptions for the field-level consumer ratchet.

The gate flags **new** unread leaf names. Stock unread names live here, grouped
by why nobody reads them today — not a flat 50-line dump. Adding a name requires
a factual reason. Deleting a contract field to go green is a contract change and
is out of scope for this gate.

Keys are **leaf names** (last path segment), matching the gate's leaf-zero-hit
criterion. A name that later gains a consumer can stay; the gate does not reverse
ratchet.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class FieldConsumerBaselineGroup:
    id: str
    reason: str
    leaves: frozenset[str]


FIELD_CONSUMER_BASELINE: tuple[FieldConsumerBaselineGroup, ...] = (
    FieldConsumerBaselineGroup(
        id="tool_use_end.audience",
        reason="tool_use_end.audience 标记内部工具输出；客户端未按此分支。",
        leaves=frozenset({"audience"}),
    ),
    FieldConsumerBaselineGroup(
        id="evidence_ledger.doc_kind",
        reason="回合台账 JSON 透传 doc_kind；徽章读 dossier_label 等，不读此叶。",
        leaves=frozenset({"doc_kind"}),
    ),
    FieldConsumerBaselineGroup(
        id="turn_queue_started.remaining_depth",
        reason="排队出队帧用来清 queue_id 轻态；remaining_depth 未读。",
        leaves=frozenset({"remaining_depth"}),
    ),
    FieldConsumerBaselineGroup(
        id="ask_option.review_kind",
        reason=(
            "日复盘卡已撤；checkpoint 选项上的 review_kind / slug "
            "仍在 wire（契约注明 historical events），桌面不读。"
        ),
        leaves=frozenset({"review_kind", "slug"}),
    ),
)


def baseline_leaf_names() -> frozenset[str]:
    names: set[str] = set()
    for group in FIELD_CONSUMER_BASELINE:
        names |= set(group.leaves)
    return frozenset(names)


def duplicate_baseline_leaves() -> dict[str, tuple[str, ...]]:
    """Leaf → group ids, only for names claimed by more than one group."""
    owners: dict[str, list[str]] = {}
    for group in FIELD_CONSUMER_BASELINE:
        for leaf in group.leaves:
            owners.setdefault(leaf, []).append(group.id)
    return {leaf: tuple(ids) for leaf, ids in owners.items() if len(ids) > 1}
