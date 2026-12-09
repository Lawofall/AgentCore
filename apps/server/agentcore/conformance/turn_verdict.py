"""Optional turnOutcome comparison sidecar on conformance fixtures.

Not a third UI arbiter. Probe vectors (``turn_verdict_*``) get a *partial*
envelope of wire-grounded / already-documented host facts so both frontends'
native ``lib/turnOutcome`` outputs can be diffed by the existing harness.

``VECTORS`` is empty and no fixture carries ``turnVerdict`` today — the only
historical vector (``turn_verdict_team_host`` / ``hasTeamStrip``) described the
multi-agent team strip and was removed with it. Re-add a branch here only when
a real ``turn_verdict_*`` vector lands in ``vectors/``.
"""

from __future__ import annotations

from typing import Any


def project_turn_verdict(name: str, _projected: dict[str, Any]) -> dict[str, Any] | None:
    del name  # no live turn_verdict_* vectors yet — see module docstring
    return None
