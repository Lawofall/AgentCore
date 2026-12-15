"""Envelope projections stored on an assembly.

The account routes read and write the starred assembly. A conversation route
writes the assembly that conversation points at.
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from agentcore.api.dependencies import AuthUser, get_user_repo
from agentcore.core.errors import ValidationError
from agentcore.db.repositories import UserRepository
from agentcore.agents.envelope_switches import (
    PROJECTIONS,
    normalize_omitted_projections,
)

router = APIRouter(tags=["envelope-switches"])


class EnvelopeSwitchRow(BaseModel):
    id: str
    label: str
    summary: str
    off: bool


class EnvelopeSwitchboardView(BaseModel):
    omitted: list[str]
    switches: list[EnvelopeSwitchRow]


class EnvelopeSwitchUpdate(BaseModel):
    omitted: list[str] = Field(default_factory=list)


def _view(raw: object) -> EnvelopeSwitchboardView:
    omitted = list(normalize_omitted_projections(raw))
    off = set(omitted)
    return EnvelopeSwitchboardView(
        omitted=omitted,
        switches=[
            EnvelopeSwitchRow(
                id=row.id,
                label=row.label,
                summary=row.summary,
                off=row.id in off,
            )
            for row in PROJECTIONS
        ],
    )


async def omitted_projections_for_user(session: object, user_id: str) -> list[str]:
    """Omitted envelope projection ids for ``user_id`` (empty list = all 4 enabled)."""
    from agentcore.db.models import LlmModelProfile

    user = await UserRepository(session).get_by_id(user_id)  # type: ignore[arg-type]
    aid = getattr(user, "default_assembly_id", None) if user else None
    if not aid:
        return []
    row = await session.get(LlmModelProfile, aid)  # type: ignore[attr-defined]
    if row is None or row.user_id != user_id:
        return []
    from agentcore.assembly.recipes import surface_from_row

    return list(normalize_omitted_projections(surface_from_row(row).omitted_projections))


@router.get("/users/me/envelope-switches", response_model=EnvelopeSwitchboardView)
async def get_account_envelope_switches(
    user: AuthUser,
    users: UserRepository = Depends(get_user_repo),
) -> EnvelopeSwitchboardView:
    return _view(await omitted_projections_for_user(users._session, user.user_id))


@router.put("/users/me/envelope-switches", response_model=EnvelopeSwitchboardView)
async def put_account_envelope_switches(
    body: EnvelopeSwitchUpdate,
    user: AuthUser,
    users: UserRepository = Depends(get_user_repo),
) -> EnvelopeSwitchboardView:
    from agentcore.llm.model_profiles import LlmModelProfileService

    omitted = list(normalize_omitted_projections(body.omitted))
    svc = LlmModelProfileService(users._session)
    aid = await svc.ensure_writable_star(user.user_id)
    if not aid:
        raise ValidationError("还没有可写入的账号配置")
    await users.set_omitted_projections(user.user_id, omitted)
    return _view(omitted)
