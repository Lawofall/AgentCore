"""Authentication service: login, token refresh, logout, profile & password ops.

Holds all auth business logic and policy:
- brute-force lockout (failed-attempt counting + temporary lock),
- refresh-token rotation with reuse detection (a presented token that was
  already rotated/revoked compromises the whole family -> revoke it).

Repositories do pure data access; ``security`` does hashing/JWT; the HTTP layer
stays thin. The service depends on repository instances so it is unit-testable
with in-memory fakes (no DB).
"""

import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.auth.client import ClientPlatform, is_product_platform, platform_to_audience
from agentcore.auth.email_codes import normalize_email
from agentcore.auth.mfa import AdminMfaService
from agentcore.config import settings
from agentcore.core.errors import (
    AccountLockedError,
    AdminProductForbiddenError,
    AuthenticationError,
    NotFoundError,
    ValidationError,
)
from agentcore.core.logging import get_logger
from agentcore.core.types import new_id
from agentcore.db.models import RefreshToken, User
from agentcore.db.repositories import (
    CredentialsRepository,
    RefreshTokenRepository,
    UserRepository,
)
from agentcore.security import (
    create_access_token,
    create_mfa_pending_token,
    decode_mfa_pending_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    verify_password,
)
from agentcore.security.tokens import TokenAudience

logger = get_logger(__name__)


def _subject_hash(email: str) -> str:
    """Short SHA-256 of normalized email — audit subject without plaintext identity."""
    return hashlib.sha256(email.strip().lower().encode()).hexdigest()[:16]


_MIN_PASSWORD_LENGTH = 8
_MAX_FAILED_ATTEMPTS = 5
_LOCKOUT_DURATION = timedelta(minutes=10)
# Benign-concurrency grace for refresh rotation: a just-rotated token re-presented
# within this window is treated as the *same* logical refresh, not a leak.
_REFRESH_REUSE_GRACE = timedelta(seconds=10)

# Constant-time login: an argon2 hash of a throwaway value so "no such user"
# costs the same wall-clock as "wrong password" (SEC-004).
_DUMMY_PASSWORD_HASH = hash_password("agentcore-login-timing-equalizer")

_UNSET: Any = object()


@dataclass(frozen=True)
class TokenPair:
    """Access JWT + opaque refresh token (raw form, for the caller to set as cookies)."""

    access_token: str
    refresh_token: str


@dataclass(frozen=True)
class LoginResult:
    """Outcome of a credential check — tokens may be deferred for MFA."""

    user: User
    tokens: TokenPair | None = None
    mfa_required: bool = False
    pending_token: str | None = None
    mfa_setup_required: bool = False


@dataclass(frozen=True)
class SessionMeta:
    """Request-bound session bookkeeping captured at login / refresh."""

    platform: ClientPlatform | None = None
    ip: str | None = None


@dataclass(frozen=True)
class AuthSession:
    """One active login session (refresh-token family), for admin drill-down."""

    id: str
    platform: str | None
    ip: str | None
    created_at: datetime
    last_used_at: datetime
    current: bool


class AuthService:
    def __init__(
        self,
        *,
        users: UserRepository,
        credentials: CredentialsRepository,
        refresh_tokens: RefreshTokenRepository,
        mfa: AdminMfaService | None = None,
        session: AsyncSession | None = None,
    ) -> None:
        self._users = users
        self._credentials = credentials
        self._refresh_tokens = refresh_tokens
        self._mfa = mfa
        self._session = session

    async def _commit(self) -> None:
        """Commit after a multi-repo composite; no-op for unit-test fakes."""
        if self._session is not None:
            await self._session.commit()

    async def _resolve_login_user(self, raw_email: str) -> User | None:
        """Normalize and look up by email. Malformed shapes return None for uniform 401."""
        try:
            email = normalize_email(raw_email)
        except ValidationError:
            return None
        return await self._users.get_by_email(email)

    async def login(
        self,
        *,
        email: str,
        password: str,
        platform: ClientPlatform = "desktop",
        meta: SessionMeta | None = None,
    ) -> LoginResult:
        user = await self._resolve_login_user(email)
        creds = await self._credentials.get_by_user_id(user.user_id) if user else None
        # Uniform failure: never reveal whether the account exists (SEC-004).
        if user is None or creds is None:
            verify_password(password, _DUMMY_PASSWORD_HASH)
            logger.warning(
                "auth.login_failed",
                reason="unknown",
                subject=_subject_hash(email),
                platform=platform,
            )
            raise AuthenticationError("邮箱或密码错误")

        now = datetime.now(UTC)
        if creds.locked_until is not None and creds.locked_until > now:
            logger.warning(
                "auth.login_failed",
                reason="locked",
                user_id=user.user_id,
                platform=platform,
            )
            raise AccountLockedError(locked_until=creds.locked_until, now=now)

        if not verify_password(password, creds.password_hash):
            attempts = await self._register_failure(creds.user_id, now)
            locked = attempts >= _MAX_FAILED_ATTEMPTS
            logger.warning(
                "auth.login_failed",
                reason="locked" if locked else "password",
                user_id=user.user_id,
                platform=platform,
            )
            if locked:
                raise AccountLockedError(locked_until=now + _LOCKOUT_DURATION, now=now)
            raise AuthenticationError("邮箱或密码错误")

        if creds.failed_attempts or creds.locked_until is not None:
            await self._credentials.reset_failure_state(user.user_id)

        if user.role == "admin" and is_product_platform(platform):
            raise AdminProductForbiddenError()

        if user.role != "admin" and platform == "admin":
            logger.warning(
                "auth.login_failed",
                reason="role",
                user_id=user.user_id,
                platform=platform,
            )
            raise AuthenticationError("邮箱或密码错误")

        audience = platform_to_audience(platform)
        session_meta = meta or SessionMeta(platform=platform)

        if user.role == "admin":
            if (
                settings.admin_mfa_required
                and self._mfa is not None
                and await self._mfa.is_enrolled(user.user_id)
            ):
                pending = create_mfa_pending_token(
                    user.user_id,
                    audience=audience,
                )
                return LoginResult(
                    user=user,
                    mfa_required=True,
                    pending_token=pending,
                )
            tokens = await self._issue_tokens(
                user.user_id,
                family=new_id(),
                now=now,
                audience=audience,
                meta=session_meta,
            )
            return LoginResult(
                user=user,
                tokens=tokens,
                mfa_setup_required=settings.admin_mfa_required,
            )

        tokens = await self._issue_tokens(
            user.user_id,
            family=new_id(),
            now=now,
            audience=audience,
            meta=session_meta,
        )
        return LoginResult(user=user, tokens=tokens)

    async def complete_mfa_login(
        self,
        *,
        pending_token: str,
        code: str | None = None,
        recovery_code: str | None = None,
        meta: SessionMeta | None = None,
    ) -> tuple[User, TokenPair]:
        if self._mfa is None:
            raise AuthenticationError("MFA not configured")
        user_id, audience = decode_mfa_pending_token(pending_token)
        user = await self._users.get_by_id(user_id)
        if user is None or user.status != "active" or user.role != "admin":
            raise AuthenticationError("Invalid or expired MFA session")
        verified = False
        method: str
        if code:
            method = "totp"
            verified = await self._mfa.verify_code(user_id=user_id, code=code.strip())
        elif recovery_code:
            method = "recovery"
            verified = await self._mfa.verify_recovery_code(
                user_id=user_id, code=recovery_code.strip()
            )
        else:
            raise ValidationError("请输入验证码或恢复码")
        if not verified:
            logger.warning(
                "auth.login_failed",
                reason="mfa",
                method=method,
                user_id=user_id,
            )
            raise AuthenticationError("验证码无效或已过期")
        if method == "recovery":
            logger.info("auth.mfa_recovery_used", user_id=user_id)
        now = datetime.now(UTC)
        platform: ClientPlatform = "admin" if audience == "admin" else "desktop"
        session_meta = meta or SessionMeta(platform=platform)
        tokens = await self._issue_tokens(
            user.user_id,
            family=new_id(),
            now=now,
            audience=audience,
            meta=session_meta,
            mfa_verified=True,
        )
        return user, tokens

    async def refresh(
        self, *, refresh_token: str, meta: SessionMeta | None = None
    ) -> TokenPair:
        record = await self._refresh_tokens.get_by_hash(hash_refresh_token(refresh_token))
        now = datetime.now(UTC)

        if record is None:
            raise AuthenticationError("Invalid refresh token")

        if record.revoked_at is not None:
            await self._refresh_tokens.revoke_family(record.token_family)
            raise AuthenticationError("Refresh token reuse detected")

        try:
            self._assert_family_within_max(record, now=now)
        except AuthenticationError:
            await self._refresh_tokens.revoke_family(record.token_family)
            raise

        if record.rotated_at is not None:
            if now - record.rotated_at > _REFRESH_REUSE_GRACE:
                await self._refresh_tokens.revoke_family(record.token_family)
                raise AuthenticationError("Refresh token reuse detected")
            return await self._issue_tokens(
                record.user_id,
                family=record.token_family,
                now=now,
                audience=record.client_aud,  # type: ignore[arg-type]
                meta=self._meta_for_refresh(record, meta),
                family_started_at=record.family_started_at,
                mfa_verified=await self._refresh_mfa_verified(record),
            )

        if record.expires_at <= now:
            raise AuthenticationError("Refresh token expired")

        await self._refresh_tokens.mark_rotated(record.id, commit=False)
        pair = await self._issue_tokens(
            record.user_id,
            family=record.token_family,
            now=now,
            audience=record.client_aud,  # type: ignore[arg-type]
            meta=self._meta_for_refresh(record, meta),
            family_started_at=record.family_started_at,
            mfa_verified=await self._refresh_mfa_verified(record),
            commit=False,
        )
        await self._commit()
        return pair

    async def logout(self, *, refresh_token: str) -> None:
        record = await self._refresh_tokens.get_by_hash(hash_refresh_token(refresh_token))
        if record is not None:
            await self._refresh_tokens.revoke_family(record.token_family)

    # --- sessions ---

    async def list_sessions(
        self, *, user_id: str, current_family: str | None = None
    ) -> list[AuthSession]:
        """List active login sessions for ``user_id``, aggregated by token family."""
        tips = await self._refresh_tokens.list_active_session_tips(user_id=user_id)
        by_family: dict[str, RefreshToken] = {}
        for tip in tips:
            prev = by_family.get(tip.token_family)
            if prev is None or tip.last_used_at >= prev.last_used_at:
                by_family[tip.token_family] = tip
        sessions = [
            AuthSession(
                id=row.token_family,
                platform=row.client_platform,
                ip=row.ip,
                created_at=row.family_started_at,
                last_used_at=row.last_used_at,
                current=bool(current_family and row.token_family == current_family),
            )
            for row in by_family.values()
        ]
        sessions.sort(key=lambda s: s.last_used_at, reverse=True)
        return sessions

    async def revoke_other_sessions(self, *, user_id: str, current_family: str) -> None:
        """Revoke every family except the caller's current one."""
        await self._refresh_tokens.revoke_other_families(
            user_id, keep_family=current_family
        )
        logger.info(
            "auth.sessions_revoke_others", user_id=user_id, keep_family=current_family
        )

    async def revoke_all_sessions(self, *, user_id: str) -> None:
        """Revoke every refresh family for ``user_id`` (e.g. after MFA enrollment)."""
        await self._refresh_tokens.revoke_all_for_user(user_id)
        logger.info("auth.sessions_revoke_all", user_id=user_id)

    # --- admin account ops ---

    async def admin_set_password(
        self, *, user_id: str, new_password: str
    ) -> None:
        """Set an account's password to an admin-chosen value (设置密码).

        Revokes the user's sessions (forces re-login on every device) and clears
        any brute-force lockout.
        """
        user = await self._users.get_by_id(user_id)
        if user is None:
            raise NotFoundError("用户不存在")
        creds = await self._credentials.get_by_user_id(user_id)
        if creds is None:  # pragma: no cover - an account always has credentials
            raise NotFoundError("用户凭据不存在")
        if len(new_password) < _MIN_PASSWORD_LENGTH:
            raise ValidationError(f"密码至少需要 {_MIN_PASSWORD_LENGTH} 个字符")
        await self._credentials.set_password(
            user_id, hash_password(new_password), commit=False
        )
        await self._refresh_tokens.revoke_all_for_user(user_id, commit=False)
        await self._commit()

    async def admin_delete_account(self, *, actor_id: str, user_id: str) -> User:
        """Admin-initiated 注销 (soft-delete + anonymize + revoke sessions)."""
        if actor_id == user_id:
            raise ValidationError("不能注销自己的账户")
        user = await self._users.get_by_id(user_id)
        if user is None:
            raise NotFoundError("用户不存在")
        if user.deleted_at is not None:
            return user
        updated = await self._users.soft_delete(user_id, commit=False)
        await self._refresh_tokens.revoke_all_for_user(user_id, commit=False)
        await self._commit()
        return updated or user

    # --- self-service account ops (账户设置: 改密码 / 改昵称 / 注销) ---

    async def change_password(
        self,
        *,
        user_id: str,
        current_password: str,
        new_password: str,
        audience: TokenAudience,
        mfa_verified: bool = False,
    ) -> TokenPair:
        """Change a logged-in user's password (修改密码), verifying the current one."""
        creds = await self._credentials.get_by_user_id(user_id)
        if creds is None or not verify_password(current_password, creds.password_hash):
            raise AuthenticationError("当前密码不正确")
        if len(new_password) < _MIN_PASSWORD_LENGTH:
            raise ValidationError(f"密码至少需要 {_MIN_PASSWORD_LENGTH} 个字符")
        if verify_password(new_password, creds.password_hash):
            raise ValidationError("新密码不能与当前密码相同")
        await self._credentials.set_password(
            user_id, hash_password(new_password), commit=False
        )
        await self._refresh_tokens.revoke_all_for_user(user_id, commit=False)
        pair = await self._issue_tokens(
            user_id,
            family=new_id(),
            now=datetime.now(UTC),
            audience=audience,
            mfa_verified=mfa_verified,
            commit=False,
        )
        await self._commit()
        return pair

    async def update_profile(
        self,
        *,
        user_id: str,
        display_name: str | object = _UNSET,
    ) -> User:
        """Update a user's display name (昵称), returning the updated row."""
        user = await self._users.get_by_id(user_id)
        if user is None:
            raise NotFoundError("用户不存在")
        if display_name is _UNSET:
            return user
        name = display_name.strip() if isinstance(display_name, str) else ""
        if not name:
            raise ValidationError("昵称不能为空")
        updated = await self._users.update(user_id, display_name=name)
        return updated or user

    async def delete_account(self, *, user_id: str, password: str) -> None:
        """Self-service account deletion (注销账户): verify password, then soft-delete."""
        user = await self._users.get_by_id(user_id)
        if user is None:
            raise NotFoundError("用户不存在")
        creds = await self._credentials.get_by_user_id(user_id)
        if creds is None or not verify_password(password, creds.password_hash):
            raise AuthenticationError("密码不正确")
        await self._users.soft_delete(user_id, commit=False)
        await self._refresh_tokens.revoke_all_for_user(user_id, commit=False)
        await self._commit()

    # --- internals ---

    async def _issue_tokens(
        self,
        user_id: str,
        *,
        family: str,
        now: datetime,
        audience: TokenAudience,
        meta: SessionMeta | None = None,
        family_started_at: datetime | None = None,
        mfa_verified: bool = False,
        commit: bool = True,
    ) -> TokenPair:
        raw, token_hash = generate_refresh_token()
        started = family_started_at or now
        expires_at = now + timedelta(days=settings.jwt_refresh_token_expire_days)
        platform = meta.platform if meta else None
        await self._refresh_tokens.create(
            user_id=user_id,
            token_hash=token_hash,
            token_family=family,
            expires_at=expires_at,
            client_aud=audience,
            client_platform=platform,
            ip=meta.ip if meta else None,
            family_started_at=started,
            last_used_at=now,
            commit=commit,
        )
        return TokenPair(
            access_token=create_access_token(
                user_id,
                audience=audience,
                family=family,
                mfa_verified=mfa_verified,
            ),
            refresh_token=raw,
        )

    async def _refresh_mfa_verified(self, record: RefreshToken) -> bool:
        if record.client_aud != "admin" or self._mfa is None:
            return False
        return await self._mfa.is_enrolled(record.user_id)

    def _meta_for_refresh(
        self, record: RefreshToken, request_meta: SessionMeta | None
    ) -> SessionMeta:
        raw_platform = record.client_platform
        platform: ClientPlatform | None = (
            raw_platform
            if raw_platform in ("desktop", "mobile", "admin", "web")
            else None  # type: ignore[assignment]
        )
        if request_meta is None:
            return SessionMeta(platform=platform, ip=record.ip)
        return SessionMeta(platform=platform, ip=request_meta.ip or record.ip)

    def _assert_family_within_max(self, record: RefreshToken, *, now: datetime) -> None:
        started = record.family_started_at
        if record.client_aud == "admin":
            max_age = timedelta(hours=settings.admin_refresh_family_max_hours)
        else:
            max_age = timedelta(days=settings.refresh_family_max_days)
        if now - started > max_age:
            raise AuthenticationError("Refresh token family expired")

    async def _register_failure(self, user_id: str, now: datetime) -> int:
        return await self._credentials.increment_failure(
            user_id,
            max_attempts=_MAX_FAILED_ATTEMPTS,
            lock_until=now + _LOCKOUT_DURATION,
        )
