"""Environment envelope projections rendered into `<runtime_env>`.

Empty omission list = every projection active. Turning a row off drops only that
fact line from `<runtime_env>` on subsequent turns.
"""

from __future__ import annotations

from contextvars import ContextVar, Token
from dataclasses import dataclass

RUNTIME_DATE = "runtime_date"
SYSTEM = "system"
GIT = "git"
INTERPRETERS = "interpreters"


@dataclass(frozen=True)
class EnvelopeProjection:
    id: str
    label: str
    summary: str


# Vocabulary order is the toolbox order and the normalize order.
# Only projections actively rendered into `<runtime_env>` by `agents/context.py` live here.
PROJECTIONS: tuple[EnvelopeProjection, ...] = (
    EnvelopeProjection(
        RUNTIME_DATE,
        "日期",
        "向 Agent 注入当前本地日期、星期与时区。",
    ),
    EnvelopeProjection(
        SYSTEM,
        "系统",
        "向 Agent 注入当前操作系统与默认 Shell，避免写错跨平台命令。",
    ),
    EnvelopeProjection(
        INTERPRETERS,
        "解释器",
        "向 Agent 注入本机已安装的常用工具链（Python / Node / pnpm / uv / Git）。",
    ),
    EnvelopeProjection(
        GIT,
        "Git",
        "若全局默认工作目录本身为 Git 仓库，向 Agent 注入当前分支。",
    ),
)

_ALLOWED = tuple(row.id for row in PROJECTIONS)


def all_projection_ids() -> tuple[str, ...]:
    """Every envelope row, in assembly-page order."""
    return _ALLOWED


_OMITTED: ContextVar[frozenset[str]] = ContextVar(
    "envelope_omissions",
    default=frozenset(),
)


def normalize_omitted_projections(raw: object) -> tuple[str, ...]:
    """Keep known ids, drop the rest, stable vocabulary order."""
    if not isinstance(raw, list):
        return ()
    present = {item for item in raw if isinstance(item, str)}
    return tuple(name for name in _ALLOWED if name in present)


def bind_envelope_omissions(raw: object) -> Token[frozenset[str]]:
    """Publish this turn entry's omissions. Reset with :func:`reset_envelope_omissions`."""
    return _OMITTED.set(frozenset(normalize_omitted_projections(raw)))


def reset_envelope_omissions(token: Token[frozenset[str]]) -> None:
    _OMITTED.reset(token)


def current_omitted_projections() -> frozenset[str]:
    return _OMITTED.get()


def include_projection(projection_id: str) -> bool:
    """True when this turn still tells the model that line."""
    return projection_id not in _OMITTED.get()


def include_runtime_date() -> bool:
    return include_projection(RUNTIME_DATE)
