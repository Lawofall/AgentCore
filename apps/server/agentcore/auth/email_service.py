"""Email verification + password-reset flows (verify-then-create)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from agentcore.auth.email_codes import (
    generate_email_code,
    hash_email_code,
    normalize_email,
    verify_email_code,
)
from agentcore.auth.email_rate_limit import enforce_email_send_rate_limit
from agentcore.config import settings
from agentcore.core.errors import AuthorizationError, ValidationError
from agentcore.core.logging import get_logger
from agentcore.db.models import EmailChallenge, User
from agentcore.db.repositories import (
    CredentialsRepository,
    EmailChallengeRepository,
    RefreshTokenRepository,
    UserRepository,
)
from agentcore.mail.sender import (
    PURPOSE_PASSWORD_RESET,
    PURPOSE_REGISTER,
    EmailSender,
    EmailSendError,
)
from agentcore.security import hash_password

logger = get_logger(__name__)

_MIN_PASSWORD_LENGTH = 8
_INVALID_CODE = "验证码无效或已过期"
_TOO_MANY_TRIES = "验证码错误次数过多，请重新获取"
_SEND_FAILED = "验证码发送失败，请稍后重试"


class EmailAuthService:
    def __init__(
        self,
        *,
        users: UserRepository,
        credentials: CredentialsRepository,
        refresh_tokens: RefreshTokenRepository,
        challenges: EmailChallengeRepository,
        mailer: EmailSender,
        session: AsyncSession | None = None,
    ) -> None:
        self._users = users
        self._credentials = credentials
        self._refresh_tokens = refresh_tokens
        self._challenges = challenges
        self._mailer = mailer
        self._session = session

    async def _commit(self) -> None:
        if self._session is not None:
            await self._session.commit()

    async def _rollback(self) -> None:
        if self._session is not None:
            await self._session.rollback()

    def _ttl(self) -> timedelta:
        return timedelta(seconds=settings.email_code_ttl_seconds)

    async def _deliver_code(
        self, *, to: str, purpose: str, code: str, raise_on_failure: bool = True
    ) -> None:
        """Hand off a code. Transport failure is never a 500.

        Register raises 422 so the user can retry. Password-forgot swallows
        (``raise_on_failure=False``) so a downed SMTP cannot distinguish a live
        inbox from a missing one — that endpoint is always 202.
        """
        try:
            await self._mailer.send_verification_code(
                to=to,
                purpose=purpose,
                code=code,
                ttl_seconds=settings.email_code_ttl_seconds,
            )
        except EmailSendError:
            if raise_on_failure:
                raise ValidationError(_SEND_FAILED) from None
            logger.warning("email.send_failed", purpose=purpose)

    async def start_registration(
        self,
        *,
        email: str,
        client_ip: str | None = None,
    ) -> int:
        if not settings.registration_open:
            raise AuthorizationError("注册已关闭")
        email = normalize_email(email)
        holder = await self._users.get_by_email(email)
        if holder is not None:
            raise ValidationError("该邮箱已被占用")

        enforce_email_send_rate_limit(email=email, ip=client_ip or "unknown")

        now = datetime.now(UTC)
        expires_at = now + self._ttl()
        code = generate_email_code()
        await self._challenges.upsert(
            purpose=PURPOSE_REGISTER,
            email=email,
            code_hash=hash_email_code(code),
            expires_at=expires_at,
            commit=True,
        )
        await self._deliver_code(to=email, purpose=PURPOSE_REGISTER, code=code)
        logger.info("auth.register_code_sent", email_domain=email.rsplit("@", 1)[-1])
        return settings.email_code_ttl_seconds

    async def verify_registration(
        self,
        *,
        email: str,
        code: str,
        password: str,
        display_name: str | None = None,
        registration_ip: str | None = None,
    ) -> User:
        if not settings.registration_open:
            raise AuthorizationError("注册已关闭")
        if len(password) < _MIN_PASSWORD_LENGTH:
            raise ValidationError(f"密码至少需要 {_MIN_PASSWORD_LENGTH} 个字符")
        email = normalize_email(email)
        challenge = await self._assert_code(
            purpose=PURPOSE_REGISTER, email=email, code=code
        )
        if await self._users.get_by_email(email) is not None:
            raise ValidationError("该邮箱已被占用")

        nickname = (display_name or "").strip()
        final_display_name = nickname if nickname else email.split("@", 1)[0]
        try:
            user = await self._users.create(
                email=email,
                display_name=final_display_name,
                registration_ip=registration_ip,
                commit=False,
            )
            await self._credentials.create(
                user_id=user.user_id,
                password_hash=hash_password(password),
                commit=False,
            )
            await self._challenges.consume(challenge.id, commit=False)
            await self._commit()
        except IntegrityError:
            await self._rollback()
            raise ValidationError("该邮箱已被占用") from None
        logger.info("auth.register", user_id=user.user_id)
        return user

    async def start_password_reset(self, *, email: str, client_ip: str | None = None) -> int:
        try:
            email = normalize_email(email)
        except ValidationError:
            # Same 202 as a well-formed unknown inbox — do not leak shape vs existence.
            return settings.email_code_ttl_seconds
        enforce_email_send_rate_limit(email=email, ip=client_ip or "unknown")
        user = await self._users.get_by_email(email)
        if user is not None and user.deleted_at is None:
            code = generate_email_code()
            expires_at = datetime.now(UTC) + self._ttl()
            await self._challenges.upsert(
                purpose=PURPOSE_PASSWORD_RESET,
                email=email,
                user_id=user.user_id,
                code_hash=hash_email_code(code),
                expires_at=expires_at,
                commit=True,
            )
            await self._deliver_code(
                to=email,
                purpose=PURPOSE_PASSWORD_RESET,
                code=code,
                raise_on_failure=False,
            )
        logger.info("auth.password_reset_requested")
        return settings.email_code_ttl_seconds

    async def reset_password(self, *, email: str, code: str, new_password: str) -> None:
        if len(new_password) < _MIN_PASSWORD_LENGTH:
            raise ValidationError(f"密码至少需要 {_MIN_PASSWORD_LENGTH} 个字符")
        email = normalize_email(email)
        challenge = await self._assert_code(
            purpose=PURPOSE_PASSWORD_RESET, email=email, code=code
        )
        user = await self._users.get_by_email(email)
        if (
            user is None
            or user.deleted_at is not None
            or challenge.user_id not in (None, user.user_id)
        ):
            raise ValidationError(_INVALID_CODE)
        await self._credentials.set_password(
            user.user_id, hash_password(new_password), commit=False
        )
        await self._refresh_tokens.revoke_all_for_user(user.user_id, commit=False)
        await self._challenges.consume(challenge.id, commit=False)
        await self._commit()
        logger.info("auth.password_reset", user_id=user.user_id)

    async def _assert_code(
        self, *, purpose: str, email: str, code: str
    ) -> EmailChallenge:
        challenge = await self._challenges.get(purpose=purpose, email=email)
        now = datetime.now(UTC)
        live = (
            challenge is not None
            and challenge.consumed_at is None
            and challenge.expires_at > now
            and challenge.attempt_count < settings.email_code_max_attempts
        )
        stored = challenge.code_hash if challenge is not None and live else None
        ok = verify_email_code(code.strip(), stored)
        if not live or not ok:
            if live and challenge is not None:
                attempts = await self._challenges.record_failure(
                    challenge.id,
                    max_attempts=settings.email_code_max_attempts,
                    commit=True,
                )
                if attempts >= settings.email_code_max_attempts:
                    raise ValidationError(_TOO_MANY_TRIES)
            raise ValidationError(_INVALID_CODE)
        assert challenge is not None
        return challenge
