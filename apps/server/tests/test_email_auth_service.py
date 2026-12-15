"""Unit tests for EmailAuthService (in-memory fakes, no DB)."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from agentcore.auth.email_service import EmailAuthService
from agentcore.config import settings
from agentcore.core.errors import AuthorizationError, ValidationError
from agentcore.core.types import new_id
from agentcore.mail.sender import EmailSendError
from agentcore.security import hash_password, verify_password
from tests.test_auth_service import FakeCredentials, FakeRefreshTokens, FakeUsers

_PW = "password123"


class RecordingMailer:
    def __init__(self) -> None:
        self.sends: list[SimpleNamespace] = []

    async def send_verification_code(self, *, to, purpose, code, ttl_seconds):
        self.sends.append(
            SimpleNamespace(to=to, purpose=purpose, code=code, ttl_seconds=ttl_seconds)
        )

    @property
    def last_code(self) -> str:
        return self.sends[-1].code


class FakeChallenges:
    def __init__(self) -> None:
        self.rows: dict[tuple[str, str], SimpleNamespace] = {}

    async def get(self, *, purpose, email):
        return self.rows.get((purpose, email))

    async def upsert(
        self,
        *,
        purpose,
        email,
        code_hash,
        expires_at,
        user_id=None,
        commit=True,
    ):
        row = SimpleNamespace(
            id=new_id(),
            purpose=purpose,
            email=email,
            user_id=user_id,
            code_hash=code_hash,
            expires_at=expires_at,
            attempt_count=0,
            consumed_at=None,
        )
        self.rows[(purpose, email)] = row
        return row

    async def record_failure(self, challenge_id, *, max_attempts, commit=True):
        row = next(r for r in self.rows.values() if r.id == challenge_id)
        row.attempt_count += 1
        if row.attempt_count >= max_attempts:
            row.consumed_at = datetime.now(UTC)
        return row.attempt_count

    async def consume(self, challenge_id, *, commit=True):
        row = next(r for r in self.rows.values() if r.id == challenge_id)
        row.consumed_at = datetime.now(UTC)


def _make():
    users = FakeUsers()
    creds = FakeCredentials()
    tokens = FakeRefreshTokens()
    challenges = FakeChallenges()
    mailer = RecordingMailer()
    svc = EmailAuthService(
        users=users,
        credentials=creds,
        refresh_tokens=tokens,
        challenges=challenges,
        mailer=mailer,
        session=None,
    )
    return svc, users, creds, tokens, challenges, mailer


@pytest.fixture(autouse=True)
def _open_and_unthrottled(monkeypatch):
    monkeypatch.setattr(settings, "registration_open", True)
    monkeypatch.setattr(settings, "rate_limit_enabled", False)


async def test_start_registration_rejects_taken_email():
    svc, users, _c, _t, _ch, mailer = _make()
    await users.create(email="ada@example.com")
    with pytest.raises(ValidationError, match="邮箱"):
        await svc.start_registration(email="ada@example.com")
    assert mailer.sends == []


async def test_register_verify_creates_account():
    svc, _users, creds, _t, challenges, mailer = _make()
    ttl = await svc.start_registration(email="Ada@Example.com")
    assert ttl == settings.email_code_ttl_seconds
    assert len(mailer.sends) == 1
    user = await svc.verify_registration(
        email="ada@example.com",
        code=mailer.last_code,
        password=_PW,
        registration_ip="203.0.113.9",
    )
    assert user.email == "ada@example.com"
    assert user.display_name == "ada"
    assert user.registration_ip == "203.0.113.9"
    stored = await creds.get_by_user_id(user.user_id)
    assert stored is not None and verify_password(_PW, stored.password_hash)
    challenge = await challenges.get(purpose="register", email="ada@example.com")
    assert challenge.consumed_at is not None


async def test_register_verify_uses_optional_display_name():
    svc, _u, _c, _t, _ch, mailer = _make()
    await svc.start_registration(email="ada@example.com")
    user = await svc.verify_registration(
        email="ada@example.com",
        code=mailer.last_code,
        password=_PW,
        display_name="  Ada Lovelace ",
    )
    assert user.display_name == "Ada Lovelace"


async def test_register_verify_rejects_short_password():
    svc, _u, _c, _t, _ch, mailer = _make()
    await svc.start_registration(email="short@example.com")
    with pytest.raises(ValidationError, match="密码"):
        await svc.verify_registration(
            email="short@example.com", code=mailer.last_code, password="short"
        )


async def test_register_verify_rejects_wrong_code_then_invalidates():
    svc, _u, _c, _t, _ch, mailer = _make()
    await svc.start_registration(email="bob@example.com")
    for _ in range(settings.email_code_max_attempts - 1):
        with pytest.raises(ValidationError, match="无效或已过期"):
            await svc.verify_registration(
                email="bob@example.com", code="000000", password=_PW
            )
    with pytest.raises(ValidationError, match="错误次数过多"):
        await svc.verify_registration(
            email="bob@example.com", code="000000", password=_PW
        )
    with pytest.raises(ValidationError, match="无效或已过期"):
        await svc.verify_registration(
            email="bob@example.com", code=mailer.last_code, password=_PW
        )


async def test_register_verify_is_one_time():
    svc, _u, _c, _t, _ch, mailer = _make()
    await svc.start_registration(email="cam@example.com")
    code = mailer.last_code
    await svc.verify_registration(email="cam@example.com", code=code, password=_PW)
    with pytest.raises(ValidationError, match="无效或已过期"):
        await svc.verify_registration(email="cam@example.com", code=code, password=_PW)


async def test_register_verify_rejects_expired_code():
    svc, _u, _c, _t, challenges, mailer = _make()
    await svc.start_registration(email="dot@example.com")
    row = await challenges.get(purpose="register", email="dot@example.com")
    row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
    with pytest.raises(ValidationError, match="无效或已过期"):
        await svc.verify_registration(
            email="dot@example.com", code=mailer.last_code, password=_PW
        )


async def test_start_registration_send_failure_is_validation_error():
    svc, _u, _c, _t, challenges, _m = _make()

    class _Boom:
        async def send_verification_code(self, **_kwargs):
            raise EmailSendError("smtp send failed")

    svc._mailer = _Boom()
    with pytest.raises(ValidationError, match="发送失败"):
        await svc.start_registration(email="ada@example.com")
    assert await challenges.get(purpose="register", email="ada@example.com") is not None


async def test_start_registration_closed(monkeypatch):
    monkeypatch.setattr(settings, "registration_open", False)
    svc, *_ = _make()
    with pytest.raises(AuthorizationError, match="注册已关闭"):
        await svc.start_registration(email="eve@example.com")


async def test_password_forgot_always_accepted_unknown_email():
    svc, _u, _c, _t, _ch, mailer = _make()
    ttl = await svc.start_password_reset(email="ghost@example.com")
    assert ttl == settings.email_code_ttl_seconds
    assert mailer.sends == []


async def test_password_forgot_send_failure_matches_unknown_email():
    svc, users, _c, _t, _ch, _m = _make()
    await users.create(email="gia@example.com")

    class _Boom:
        async def send_verification_code(self, **_kwargs):
            raise EmailSendError("smtp send failed")

    svc._mailer = _Boom()
    known = await svc.start_password_reset(email="gia@example.com")
    unknown = await svc.start_password_reset(email="ghost@example.com")
    assert known == unknown == settings.email_code_ttl_seconds


async def test_password_reset_rotates_hash_and_revokes_sessions():
    svc, users, creds, tokens, _ch, mailer = _make()
    user = await users.create(email="gia@example.com")
    await creds.create(user_id=user.user_id, password_hash=hash_password(_PW))
    await tokens.create(
        user_id=user.user_id,
        token_hash="old",
        token_family="fam",
        expires_at=datetime.now(UTC) + timedelta(days=1),
    )
    await svc.start_password_reset(email="gia@example.com")
    await svc.reset_password(
        email="gia@example.com", code=mailer.last_code, new_password="newpass99"
    )
    stored = await creds.get_by_user_id(user.user_id)
    assert stored is not None and verify_password("newpass99", stored.password_hash)
    assert all(r.revoked_at is not None for r in tokens.records.values())
