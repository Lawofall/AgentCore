"""Immutable turn projection from the §8.3 journal (唯一事实源).

``TurnState.from_journal`` projects the ordered fact stream (and LLM window)
for single-agent resume and recovery.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from agentcore.runtime.journal.fold import window_from_journal

if TYPE_CHECKING:
    from agentcore.llm.provider.protocol import LLMMessage


def _entries_upto(
    entries: list[dict[str, Any]] | None,
    upto_seq: int | None,
) -> list[dict[str, Any]] | None:
    """Slice journal facts to ``seq <= upto_seq`` (inclusive)."""
    if entries is None or upto_seq is None:
        return entries
    out: list[dict[str, Any]] = []
    for i, entry in enumerate(entries):
        seq = entry.get("seq")
        if seq is None:
            seq = i
        try:
            if int(seq) <= upto_seq:
                out.append(entry)
        except (TypeError, ValueError):
            out.append(entry)
    return out


@dataclass(frozen=True, slots=True)
class TurnState:
    """Immutable projection of one turn's journal at a point in the fact stream."""

    plan: None
    completed: dict[str, Any]
    execution_id: str | None
    coordination: None
    entries: tuple[dict[str, Any], ...]

    @classmethod
    def from_journal(
        cls,
        entries: list[dict[str, Any]] | None,
        *,
        upto_seq: int | None = None,
        display_journal: list[dict[str, Any]] | None = None,
    ) -> TurnState:
        del display_journal
        sliced = _entries_upto(entries, upto_seq) or []
        return cls(
            plan=None,
            completed={},
            execution_id=None,
            coordination=None,
            entries=tuple(sliced),
        )

    def window(
        self,
        *,
        run_id: str | None = None,
        history: list[LLMMessage] | None = None,
    ) -> list[LLMMessage] | None:
        """LLM window at this projection point (§8.3)."""
        return window_from_journal(list(self.entries), run_id=run_id, history=history)

    @property
    def unfinished_run_ids(self) -> list[str]:
        return []
