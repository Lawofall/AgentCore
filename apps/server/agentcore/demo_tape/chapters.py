"""Chapter table + seek snap helpers derived from demo-tape events (dev-only)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from agentcore.demo_tape.schema import event_type


@dataclass(frozen=True)
class TapeChapter:
    id: str
    label: str
    t_ms: int
    event_index: int


def build_chapters(events: list[dict[str, Any]]) -> list[TapeChapter]:
    """Pre-generate chapters from structured tape events.

    - 开场检索 — index 0
    - 收尾 — last ``content_delta`` (the delivered answer)
    """
    chapters: list[TapeChapter] = [TapeChapter("opening", "开场检索", 0, 0)]
    last_content: int | None = None
    for i, ev in enumerate(events):
        if event_type(ev) == "content_delta":
            last_content = i
    if last_content is not None and last_content != 0:
        chapters.append(
            TapeChapter(
                "finale",
                "收尾",
                int(events[last_content].get("t_ms") or 0),
                last_content,
            )
        )
    chapters.sort(key=lambda c: (c.t_ms, c.event_index))
    return chapters


def snap_to_event_index(events: list[dict[str, Any]], target_t_ms: int) -> int:
    """Snap a timeline scrubber position to the nearest event boundary."""
    if not events:
        return 0
    best_i = 0
    best_dist: int | None = None
    target = int(target_t_ms)
    for i, ev in enumerate(events):
        t = int(ev.get("t_ms") or 0)
        dist = abs(t - target)
        if best_dist is None or dist < best_dist:
            best_dist = dist
            best_i = i
    return best_i


def chapter_by_id(chapters: list[TapeChapter], chapter_id: str) -> TapeChapter | None:
    for ch in chapters:
        if ch.id == chapter_id:
            return ch
    return None
