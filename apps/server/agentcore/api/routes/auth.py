"""Authentication routes: register, login, refresh, logout, me (+ bearer-token twins).

The cookie flow delivers tokens as httpOnly cookies so the browser/Electron client
never handles them in JS (XSS-resistant); the refresh cookie is path-scoped to the
auth endpoints and the access cookie rides every API call. The ``/token*`` endpoints
are the body-returning twins for non-cookie clients (mobile Capacitor shell) whose
origin can't rely on SameSite cookies — they send ``Authorization: Bearer`` instead.
"""

from typing import Annotated

from fastapi import APIRouter, Cookie, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.admin.audit import record_admin_audit
from agentcore.agents.repository import AgentRepository
from agentcore.api.account_cleanup import cleanup_account_resources
from agentcore.api.dependencies import (
    ACCESS_TOKEN_COOKIE,
    AdminSessionUser,
    AuthUser,
    get_admin_mfa_service,
    get_agent_repo,
    get_auth_service,
    get_db,
    get_email_auth_service,
    get_user_llm_provider_repo,
    session_audience,
    session_mfa_verified,
)
from agentcore.api.schemas import (
    ChangePasswordRequest,
    DeleteAccountRequest,
    EmailCodeAcceptedResponse,
    LoginMfaRequest,
    LoginRequest,
    LoginResponse,
    MfaConfirmRequest,
    MfaConfirmResponse,
    MfaSetupResponse,
    MfaStatusResponse,
    PasswordForgotRequest,
    PasswordResetRequest,
    RegisterSendCodeRequest,
    RegisterVerifyRequest,
    StatusResponse,
    TokenRefreshRequest,
    TokenResponse,
    TokenRevokeRequest,
    UpdateProfileRequest,
    UserResponse,
)
from agentcore.auth import AuthService, TokenPair
from agentcore.auth.client import ClientPlatform, parse_client_platform
from agentcore.auth.email_service import EmailAuthService
from agentcore.auth.mfa import AdminMfaService
from agentcore.auth.service import LoginResult, SessionMeta
from agentcore.config import settings
from agentcore.core.errors import AuthenticationError, ValidationError
from agentcore.core.logging import get_logger
from agentcore.db.models import User
from agentcore.db.repositories import UserLlmProviderRepository
from agentcore.middleware.csrf import (
    issue_csrf_token,
    issue_csrf_token_for_cookie_session,
)
from agentcore.security.tokens import decode_access_token_claims

logger = get_logger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

REFRESH_TOKEN_COOKIE = "refresh_token"
_REFRESH_COOKIE_SUFFIX = "/v1/auth"


def _refresh_cookie_path() -> str:
    prefix = settings.cookie_path_prefix.strip().rstrip("/")
    if prefix and not prefix.startswith("/"):
        prefix = f"/{prefix}"
    return f"{prefix}{_REFRESH_COOKIE_SUFFIX}"


RefreshCookie = Annotated[str | None, Cookie(alias=REFRESH_TOKEN_COOKIE)]


def _session_meta_from_request(
    request: Request, *, platform: ClientPlatform | None = None
) -> SessionMeta:
    from agentcore.middleware.rate_limit import get_client_ip

    return SessionMeta(
        platform=platform,
        ip=get_client_ip(request),
    )


def _current_family_from_request(request: Request) -> str | None:
    fam = getattr(request.state, "token_family", None)
    return fam if isinstance(fam, str) and fam else None


def _user_response(user: User) -> UserResponse:
    return UserResponse.from_user(user)


def _login_response_for(result: LoginResult) -> LoginResponse:
    user_resp = (
        _user_response(result.user)
        if result.user is not None and not result.mfa_required
        else None
    )
    return LoginResponse(
        user=user_resp,
        mfa_required=result.mfa_required,
        pending_token=result.pending_token,
        mfa_setup_required=result.mfa_setup_required,
    )


def _set_auth_cookies(
    response: Response,
    tokens: TokenPair,
    *,
    user_id: str,
) -> None:
    response.set_cookie(
        key=ACCESS_TOKEN_COOKIE,
        value=tokens.access_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
        max_age=settings.jwt_access_token_expire_minutes * 60,
    )
    response.set_cookie(
        key=REFRESH_TOKEN_COOKIE,
        value=tokens.refresh_token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path=_refresh_cookie_path(),
        max_age=settings.jwt_refresh_token_expire_days * 86400,
    )
    if settings.csrf_enabled:
        issue_csrf_token(response, user_id)


def _clear_auth_cookies(response: Response, *, user_id: str | None = None) -> None:
    del user_id
    response.delete_cookie(ACCESS_TOKEN_COOKIE, path="/")
    response.delete_cookie(REFRESH_TOKEN_COOKIE, path=_refresh_cookie_path())


@router.post(
    "/register/send-code",
    response_model=EmailCodeAcceptedResponse,
    status_code=202,
)
async def register_send_code(
    body: RegisterSendCodeRequest,
    request: Request,
    email_auth: EmailAuthService = Depends(get_email_auth_service),
):
    """Start verify-then-create signup: send a 6-digit code to an unclaimed email."""
    from agentcore.middleware.rate_limit import get_client_ip

    expires_in = await email_auth.start_registration(
        email=body.email,
        client_ip=get_client_ip(request),
    )
    return EmailCodeAcceptedResponse(expires_in=expires_in)


@router.post("/register/verify", response_model=UserResponse, status_code=201)
async def register_verify(
    body: RegisterVerifyRequest,
    request: Request,
    email_auth: EmailAuthService = Depends(get_email_auth_service),
):
    """Complete signup: verify the 6-digit code and create the account."""
    from agentcore.middleware.rate_limit import get_client_ip

    user = await email_auth.verify_registration(
        email=body.email,
        code=body.code,
        password=body.password,
        display_name=body.display_name,
        registration_ip=get_client_ip(request),
    )
    return _user_response(user)


@router.post(
    "/password/forgot",
    response_model=EmailCodeAcceptedResponse,
    status_code=202,
)
async def password_forgot(
    body: PasswordForgotRequest,
    request: Request,
    email_auth: EmailAuthService = Depends(get_email_auth_service),
):
    from agentcore.middleware.rate_limit import get_client_ip

    expires_in = await email_auth.start_password_reset(
        email=body.email,
        client_ip=get_client_ip(request),
    )
    return EmailCodeAcceptedResponse(expires_in=expires_in)


@router.post("/password/reset", response_model=StatusResponse)
async def password_reset(
    body: PasswordResetRequest,
    email_auth: EmailAuthService = Depends(get_email_auth_service),
):
    await email_auth.reset_password(
        email=body.email,
        code=body.code,
        new_password=body.new_password,
    )
    return StatusResponse()


@router.post("/login", response_model=LoginResponse)
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    platform: Annotated[ClientPlatform, Depends(parse_client_platform)],
    service: AuthService = Depends(get_auth_service),
):
    """Cookie login with email + password."""
    result = await service.login(
        email=body.email,
        password=body.password,
        platform=platform,
        meta=_session_meta_from_request(request, platform=platform),
    )
    if result.tokens is not None:
        _set_auth_cookies(response, result.tokens, user_id=result.user.user_id)
    return _login_response_for(result)


@router.post("/login/mfa", response_model=LoginResponse)
async def login_mfa(
    body: LoginMfaRequest,
    request: Request,
    response: Response,
    platform: Annotated[ClientPlatform, Depends(parse_client_platform)],
    service: AuthService = Depends(get_auth_service),
):
    user, tokens = await service.complete_mfa_login(
        pending_token=body.pending_token,
        code=body.code,
        recovery_code=body.recovery_code,
        meta=_session_meta_from_request(request, platform=platform),
    )
    _set_auth_cookies(response, tokens, user_id=user.user_id)
    return _login_response_for(LoginResult(user=user, tokens=tokens))


@router.post("/refresh", response_model=StatusResponse)
async def refresh(
    request: Request,
    response: Response,
    refresh_token: RefreshCookie = None,
    service: AuthService = Depends(get_auth_service),
):
    if not refresh_token:
        raise AuthenticationError("Missing refresh token")
    try:
        tokens = await service.refresh(
            refresh_token=refresh_token,
            meta=_session_meta_from_request(request),
        )
    except AuthenticationError:
        _clear_auth_cookies(response)
        raise
    user_id = decode_access_token_claims(tokens.access_token)[0]
    _set_auth_cookies(response, tokens, user_id=user_id)
    return StatusResponse()


@router.post("/logout", response_model=StatusResponse)
async def logout(
    response: Response,
    refresh_token: RefreshCookie = None,
    access_token: Annotated[str | None, Cookie(alias=ACCESS_TOKEN_COOKIE)] = None,
    service: AuthService = Depends(get_auth_service),
):
    user_id: str | None = None
    if access_token:
        try:
            user_id = decode_access_token_claims(access_token)[0]
        except AuthenticationError:
            user_id = None
    if refresh_token:
        await service.logout(refresh_token=refresh_token)
    _clear_auth_cookies(response, user_id=user_id)
    return StatusResponse()


# --- Bearer-token flow (mobile Capacitor shell) ---


def _token_response(
    tokens: TokenPair,
    *,
    user: User | None = None,
) -> TokenResponse:
    return TokenResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=settings.jwt_access_token_expire_minutes * 60,
        refresh_expires_in=settings.jwt_refresh_token_expire_days * 86400,
        user=_user_response(user) if user is not None else None,
    )


@router.post("/token", response_model=TokenResponse)
async def token_login(
    body: LoginRequest,
    request: Request,
    platform: Annotated[ClientPlatform, Depends(parse_client_platform)],
    service: AuthService = Depends(get_auth_service),
):
    """Bearer-token login with email + password."""
    result = await service.login(
        email=body.email,
        password=body.password,
        platform=platform,
        meta=_session_meta_from_request(request, platform=platform),
    )
    if result.mfa_required:
        raise AuthenticationError("MFA required — complete /v1/auth/login/mfa first")
    if result.tokens is None:
        raise AuthenticationError("Login failed")
    return _token_response(result.tokens, user=result.user)


@router.post("/token/refresh", response_model=TokenResponse)
async def token_refresh(
    body: TokenRefreshRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
):
    """Rotate a bearer client's token pair."""
    tokens = await service.refresh(
        refresh_token=body.refresh_token,
        meta=_session_meta_from_request(request),
    )
    return _token_response(tokens)


@router.post("/token/revoke", response_model=StatusResponse)
async def token_revoke(
    body: TokenRevokeRequest,
    service: AuthService = Depends(get_auth_service),
):
    """Bearer-client logout: revoke the refresh token's whole family."""
    await service.logout(refresh_token=body.refresh_token)
    return StatusResponse()


@router.get("/me", response_model=UserResponse)
async def me(
    request: Request,
    response: Response,
    user: AuthUser,
):
    issue_csrf_token_for_cookie_session(request, response, user.user_id)
    return _user_response(user)


@router.post("/sessions/revoke-others", response_model=StatusResponse)
async def revoke_other_sessions(
    request: Request,
    user: AuthUser,
    service: AuthService = Depends(get_auth_service),
):
    """Log out every other device; keep the caller's current family."""
    current = _current_family_from_request(request)
    if not current:
        raise ValidationError("当前会话缺少 fam 声明，请重新登录后再试")
    await service.revoke_other_sessions(user_id=user.user_id, current_family=current)
    return StatusResponse()


@router.patch("/me", response_model=UserResponse)
async def update_me(
    body: UpdateProfileRequest,
    user: AuthUser,
    service: AuthService = Depends(get_auth_service),
):
    """Edit the signed-in user's display name (昵称)."""
    fields = body.model_dump(include=body.model_fields_set)
    updated = await service.update_profile(user_id=user.user_id, **fields)
    return _user_response(updated)


@router.post("/change-password", response_model=StatusResponse)
async def change_password(
    body: ChangePasswordRequest,
    user: AuthUser,
    request: Request,
    response: Response,
    service: AuthService = Depends(get_auth_service),
    db: AsyncSession = Depends(get_db),
):
    """Change the signed-in user's password (修改密码). All other devices are logged out."""
    tokens = await service.change_password(
        user_id=user.user_id,
        current_password=body.current_password,
        new_password=body.new_password,
        audience=session_audience(request),
        mfa_verified=session_mfa_verified(request),
    )
    _set_auth_cookies(response, tokens, user_id=user.user_id)
    if user.role == "admin":
        await record_admin_audit(
            db,
            actor_id=user.user_id,
            action="account.change_password",
            target_type="account",
        )
    return StatusResponse()


@router.delete("/me", response_model=StatusResponse)
async def delete_account(
    body: DeleteAccountRequest,
    user: AuthUser,
    response: Response,
    service: AuthService = Depends(get_auth_service),
    conversations: AgentRepository = Depends(get_agent_repo),
    llm_providers: UserLlmProviderRepository = Depends(get_user_llm_provider_repo),
):
    """Self-service account deletion (注销账户)."""
    await service.delete_account(user_id=user.user_id, password=body.password)
    await cleanup_account_resources(
        user.user_id,
        conversations=conversations,
        llm_providers=llm_providers,
    )
    _clear_auth_cookies(response, user_id=user.user_id)
    return StatusResponse()


# --- Admin MFA (TOTP) ---


@router.get("/mfa/status", response_model=MfaStatusResponse)
async def mfa_status(
    user: AdminSessionUser,
    mfa: AdminMfaService = Depends(get_admin_mfa_service),
):
    return MfaStatusResponse(
        enrolled=await mfa.is_enrolled(user.user_id),
        required=settings.admin_mfa_required,
    )


@router.post("/mfa/setup", response_model=MfaSetupResponse)
async def mfa_setup(
    user: AdminSessionUser,
    mfa: AdminMfaService = Depends(get_admin_mfa_service),
):
    payload = await mfa.begin_setup(user_id=user.user_id, email=user.email)
    return MfaSetupResponse(secret=payload.secret, otpauth_uri=payload.otpauth_uri)


@router.post("/mfa/confirm", response_model=MfaConfirmResponse)
async def mfa_confirm(
    user: AdminSessionUser,
    body: MfaConfirmRequest,
    response: Response,
    mfa: AdminMfaService = Depends(get_admin_mfa_service),
    service: AuthService = Depends(get_auth_service),
    db: AsyncSession = Depends(get_db),
):
    result = await mfa.confirm_setup(user_id=user.user_id, code=body.code)
    await service.revoke_all_sessions(user_id=user.user_id)
    _clear_auth_cookies(response, user_id=user.user_id)
    await record_admin_audit(
        db,
        actor_id=user.user_id,
        action="mfa.enroll",
        target_type="user",
        target_id=user.user_id,
    )
    return MfaConfirmResponse(recovery_codes=result.recovery_codes)
