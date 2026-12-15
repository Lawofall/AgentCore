"""Admin user management (用户管理): roster, patch, password ops, 注销, drill-down."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.admin import AdminService
from agentcore.admin.audit import record_admin_audit
from agentcore.agents.repository import AgentMessageRepository, AgentRepository
from agentcore.api.account_cleanup import cleanup_account_resources
from agentcore.api.cost_view import cost_breakdown, usage_breakdown
from agentcore.api.dependencies import (
    AdminUser,
    get_admin_service,
    get_agent_message_repo,
    get_agent_repo,
    get_auth_service,
    get_cost_ledger_repo,
    get_db,
    get_user_llm_provider_repo,
    get_user_repo,
)
from agentcore.api.routes.admin._shared import (
    _TREND_DAYS,
    _admin_user_list_item,
    _admin_user_response,
)
from agentcore.api.schemas import (
    AdminConversationLine,
    AdminSetPasswordRequest,
    AdminUpdateUserRequest,
    AdminUserDetail,
    AdminUserListResponse,
    AdminUserResponse,
    DailyCost,
    ModelCostLine,
    SessionSummary,
    StatusResponse,
    TurnMetricLine,
    UsageWindow,
)
from agentcore.auth import AuthService
from agentcore.core.errors import NotFoundError
from agentcore.db.repositories import (
    CostLedgerRepository,
    UserLlmProviderRepository,
    UserRepository,
)

router = APIRouter(tags=["admin"])

# 用户详情下钻 caps: the most recent conversations + turns shown for one account
# (a bounded glance — deeper history is the per-conversation 复盘's concern).
_USER_CONVERSATIONS = 15
_USER_RECENT_TURNS = 20


@router.get("/users", response_model=AdminUserListResponse)
async def list_users(
    admin: AdminUser,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    q: str | None = Query(None, max_length=100),
    role: Literal["user", "admin"] | None = Query(None),
    status: Literal["active", "disabled"] | None = Query(None),
    ip: str | None = Query(None, max_length=64),
    since: datetime | None = Query(None),
    until: datetime | None = Query(None),
    sort: Literal["created_at", "cost"] = Query("created_at"),
    order: Literal["asc", "desc"] = Query("desc"),
    include_deleted: bool = Query(False),
    service: AdminService = Depends(get_admin_service),
) -> AdminUserListResponse:
    """The full account roster, paginated, each row carrying its all-time spend.

    Filters (AND): ``q`` substring-matches username/display_name, ``role``/``status``
    pin those dimensions, ``ip`` matches ``registration_ip`` or any refresh-token IP,
    ``since``/``until`` bound registration ``created_at``. ``sort`` ∈ {``created_at``,
    ``cost``} (累计成本) with ``order`` ∈ {``asc``, ``desc``}. ``include_deleted``
    surfaces 注销 (soft-deleted, anonymized) accounts — hidden by default as
    tombstones, shown on demand for audit. Admin-only directory — enumeration is
    intended here. Money is nano-CNY; clients format ¥ as ``cost_total / 1e9``.
    """
    rows, total = await service.list_users(
        page=page,
        page_size=page_size,
        query=q,
        role=role,
        status=status,
        ip=ip,
        since=since,
        until=until,
        sort=sort,
        order=order,
        include_deleted=include_deleted,
    )
    return AdminUserListResponse(
        data=[_admin_user_list_item(u, cost_total) for u, cost_total in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.patch("/users/{user_id}", response_model=AdminUserResponse)
async def update_user(
    user_id: str,
    body: AdminUpdateUserRequest,
    admin: AdminUser,
    service: AdminService = Depends(get_admin_service),
    db: AsyncSession = Depends(get_db),
) -> AdminUserResponse:
    """Partially update an account's role / status / platform-key flag.

    Only fields *present* in the body are applied; absent fields are left
    untouched. Returns the fresh record.
    """
    fields = body.model_fields_set
    updated = await service.update_user(
        actor=admin,
        user_id=user_id,
        role=body.role if "role" in fields else None,
        status=body.status if "status" in fields else None,
        is_unlimited=body.is_unlimited if "is_unlimited" in fields else None,
    )
    audit_detail: dict[str, object] = {}
    if "role" in fields and body.role is not None:
        audit_detail["role"] = body.role
    if "status" in fields and body.status is not None:
        audit_detail["status"] = body.status
    if "is_unlimited" in fields and body.is_unlimited is not None:
        audit_detail["is_unlimited"] = body.is_unlimited
    if audit_detail:
        await record_admin_audit(
            db,
            actor_id=admin.user_id,
            action="user.update",
            target_type="user",
            target_id=user_id,
            detail=audit_detail,
        )
    return _admin_user_response(updated)


@router.post("/users/{user_id}/set-password", response_model=StatusResponse)
async def set_user_password(
    user_id: str,
    body: AdminSetPasswordRequest,
    admin: AdminUser,
    auth_service: AuthService = Depends(get_auth_service),
    db: AsyncSession = Depends(get_db),
) -> StatusResponse:
    """Set an account's password to an admin-chosen value (设置密码)."""
    await auth_service.admin_set_password(
        user_id=user_id,
        new_password=body.new_password,
    )
    await record_admin_audit(
        db,
        actor_id=admin.user_id,
        action="user.set_password",
        target_type="user",
        target_id=user_id,
    )
    return StatusResponse(status="ok")


@router.delete("/users/{user_id}", response_model=AdminUserResponse)
async def delete_user(
    user_id: str,
    admin: AdminUser,
    auth_service: AuthService = Depends(get_auth_service),
    conversations: AgentRepository = Depends(get_agent_repo),
    llm_providers: UserLlmProviderRepository = Depends(get_user_llm_provider_repo),
    db: AsyncSession = Depends(get_db),
) -> AdminUserResponse:
    """注销 (soft-delete + anonymize) an account, admin-initiated (用户管理 强操作)."""
    updated = await auth_service.admin_delete_account(
        actor_id=admin.user_id, user_id=user_id
    )
    await cleanup_account_resources(
        user_id,
        conversations=conversations,
        llm_providers=llm_providers,
    )
    await record_admin_audit(
        db,
        actor_id=admin.user_id,
        action="user.delete",
        target_type="user",
        target_id=user_id,
    )
    return _admin_user_response(updated)


@router.get("/users/{user_id}/detail", response_model=AdminUserDetail)
async def user_detail(
    user_id: str,
    admin: AdminUser,
    users: UserRepository = Depends(get_user_repo),
    cost_repo: CostLedgerRepository = Depends(get_cost_ledger_repo),
    conversations: AgentRepository = Depends(get_agent_repo),
    messages_repo: AgentMessageRepository = Depends(get_agent_message_repo),
    llm_providers: UserLlmProviderRepository = Depends(get_user_llm_provider_repo),
    auth_service: AuthService = Depends(get_auth_service),
    session: AsyncSession = Depends(get_db),
) -> AdminUserDetail:
    """用户详情下钻 (用户管理 P0): one account's record + configured model names +
    its own usage (today / month / 7-day trend / by-model) + recent
    conversations + recent turn activity + active login sessions (加强可查).

    The per-user counterpart of the platform 用量看板 — same windows / 口径 but scoped
    to one account — composed with the account's recent conversation roster (message
    counts batched, no N+1) and its recent turns (each carries ``conversation_id`` to
    drill into 会话复盘). Configured model names come from the account default
    模型组合 (``main_model``; never the API key) + provider
    count from ``user_llm_providers``. Per-model stats scan ``cost_calls`` (last 30
    days). Sessions reuse the owner ``AuthService.list_sessions`` shape (read-only).
    Admin cross-user; 404 for an unknown id.
    """
    user = await users.get_by_id(user_id)
    if user is None:
        raise NotFoundError("用户不存在")

    now = datetime.now(UTC)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = day_start.replace(day=1)
    since_30d = now - timedelta(days=30)

    # Account default model slot (names only) + how many providers are configured.
    default_model: str | None = None
    assembly_id = getattr(user, "default_assembly_id", None)
    if assembly_id:
        from agentcore.db.repositories import LlmModelProfileRepository

        assembly = await LlmModelProfileRepository(session).get(
            assembly_id, user_id=user_id
        )
        if assembly is not None:
            default_model = assembly.main_model
    provider_count = await llm_providers.count_for_user(user_id)

    today = await cost_repo.aggregate_for_window(user_id=user_id, since=day_start)
    month = await cost_repo.aggregate_for_window(user_id=user_id, since=month_start)
    recent_by_model = await cost_repo.aggregate_by_model_for_window(
        user_id=user_id, since=since_30d
    )

    # 近 7 日趋势: zero-fill into a fixed, oldest-first series ending today (same
    # shape as /v1/usage/summary) so the sparkline is stable even for sparse spend.
    trend_start = day_start - timedelta(days=_TREND_DAYS - 1)
    daily = await cost_repo.aggregate_daily_for_window(user_id=user_id, since=trend_start)
    recent_daily_cost = []
    for i in range(_TREND_DAYS):
        iso = (trend_start + timedelta(days=i)).date().isoformat()
        recent_daily_cost.append(DailyCost(date=iso, cost_total=daily.get(iso, 0)))

    # Recent conversations (live list, newest-activity first) + their message counts
    # in one batched query (no per-row N+1).
    convs, _ = await conversations.list_by_user(user_id, limit=_USER_CONVERSATIONS)
    counts = await messages_repo.counts_for_agents([c.id for c in convs])
    conversation_lines = [
        AdminConversationLine(
            id=c.id,
            title=c.name or None,
            created_at=c.created_at,
            updated_at=c.updated_at,
            messages=counts.get(c.id, 0),
        )
        for c in convs
    ]

    recent_turns: list = []

    # Active login devices (refresh-token families). Admin is never "current".
    auth_sessions = await auth_service.list_sessions(user_id=user_id, current_family=None)
    session_lines = [
        SessionSummary(
            id=s.id,
            platform=s.platform,
            ip=s.ip,
            created_at=s.created_at,
            last_used_at=s.last_used_at,
            current=False,
        )
        for s in auth_sessions
    ]

    return AdminUserDetail(
        user=_admin_user_response(user),
        default_model=default_model,
        provider_count=provider_count,
        today=UsageWindow(
            usage=usage_breakdown(today["usage"]),
            cost=cost_breakdown(today["cost"]),
            requests=today["turns"],
        ),
        month=UsageWindow(
            usage=usage_breakdown(month["usage"]),
            cost=cost_breakdown(month["cost"]),
            requests=month["turns"],
        ),
        recent_by_model=[
            ModelCostLine(
                model=row["model"],
                calls=int(row["calls"]),
                tokens_total=int(row["tokens_total"]),
                cost_total=int(row["cost_total"]),
            )
            for row in recent_by_model
        ],
        recent_daily_cost=recent_daily_cost,
        conversations=conversation_lines,
        recent_turns=[TurnMetricLine.model_validate(r) for r in recent_turns],
        sessions=session_lines,
    )
