"""Unit tests for AuthService using in-memory fake repositories (no DB)."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest

from agentcore.auth import AuthService
from agentcore.auth.service import SessionMeta
from agentcore.config import settings
from agentcore.core.errors import (
    AccountLockedError,
    AdminProductForbiddenError,
    AuthenticationError,
    NotFoundError,
    ValidationError,
)
from agentcore.core.types import new_id
from agentcore.security import (
    decode_access_token,
    decode_access_token_claims,
    decode_access_token_mfa_verified,
    hash_password,
    hash_refresh_token,
    verify_password,
)

_PW = "password123"


async def _do_login(svc: AuthService, **kwargs):
    result = await svc.login(**kwargs)
    assert result.tokens is not None, "expected tokens from login"
    return result.user, result.tokens


class FakeUsers:
    def __init__(self) -> None:
        self._by_id: dict = {}

    async def get_by_id(self, user_id):
        return self._by_id.get(user_id)

    async def get_by_email(self, email):
        target = email.strip().lower()
        return next(
            (u for u in self._by_id.values() if u.email and u.email.lower() == target),
            None,
        )

    async def create(
        self,
        *,
        email,
        display_name=None,
        role="user",
        status="active",
        registration_ip=None,
        commit=True,
    ):
        user = SimpleNamespace(
            user_id=new_id(),
            email=email.strip().lower(),
            display_name=display_name or "",
            role=role,
            status=status,
            registration_ip=registration_ip,
            deleted_at=None,
        )
        self._by_id[user.user_id] = user
        return user

    async def update(self, user_id, **fields):
        fields.pop("commit", None)
        user = self._by_id.get(user_id)
        if user is None:
            return None
        for key, value in fields.items():
            setattr(user, key, value)
        return user

    async def soft_delete(self, user_id, *, commit=True):
        user = self._by_id.get(user_id)
        if user is None:
            return None
        user.deleted_at = datetime.now(UTC)
        user.status = "disabled"
        user.email = f"deleted_{user_id}@deleted.invalid"
        return user


class FakeCredentials:
    def __init__(self) -> None:
        self._by_user: dict = {}

    async def create(self, *, user_id, password_hash, commit=True):
        cred = SimpleNamespace(
            user_id=user_id,
            password_hash=password_hash,
            failed_attempts=0,
            locked_until=None,
        )
        self._by_user[user_id] = cred
        return cred

    async def get_by_user_id(self, user_id):
        return self._by_user.get(user_id)

    async def increment_failure(self, user_id, *, max_attempts, lock_until):
        cred = self._by_user[user_id]
        cred.failed_attempts += 1
        cred.locked_until = lock_until if cred.failed_attempts >= max_attempts else None
        return cred.failed_attempts

    async def reset_failure_state(self, user_id):
        cred = self._by_user[user_id]
        cred.failed_attempts = 0
        cred.locked_until = None

    async def set_password(self, user_id, password_hash, *, commit=True):
        cred = self._by_user[user_id]
        cred.password_hash = password_hash
        cred.failed_attempts = 0
        cred.locked_until = None


class FakeRefreshTokens:
    def __init__(self) -> None:
        self.records: dict = {}

    async def create(
        self,
        *,
        user_id,
        token_hash,
        token_family,
        expires_at,
        client_aud="product",
        client_platform=None,
        ip=None,
        family_started_at=None,
        last_used_at=None,
        commit=True,
    ):
        now = datetime.now(UTC)
        rec = SimpleNamespace(
            id=new_id(),
            user_id=user_id,
            token_hash=token_hash,
            token_family=token_family,
            expires_at=expires_at,
            revoked_at=None,
            rotated_at=None,
            client_aud=client_aud,
            client_platform=client_platform,
            ip=ip,
            family_started_at=family_started_at or now,
            last_used_at=last_used_at or now,
            created_at=now,
        )
        self.records[rec.id] = rec
        return rec

    async def get_by_hash(self, token_hash):
        return next((r for r in self.records.values() if r.token_hash == token_hash), None)

    async def mark_rotated(self, token_id, *, commit=True):
        self.records[token_id].rotated_at = datetime.now(UTC)

    async def revoke_family(self, token_family):
        for rec in self.records.values():
            if rec.token_family == token_family and rec.revoked_at is None:
                rec.revoked_at = datetime.now(UTC)

    async def revoke_all_for_user(self, user_id, *, commit=True):
        for rec in self.records.values():
            if rec.user_id == user_id and rec.revoked_at is None:
                rec.revoked_at = datetime.now(UTC)

    async def revoke_other_families(self, user_id, *, keep_family):
        n = 0
        for rec in self.records.values():
            if (
                rec.user_id == user_id
                and rec.token_family != keep_family
                and rec.revoked_at is None
            ):
                rec.revoked_at = datetime.now(UTC)
                n += 1
        return n

    async def list_active_session_tips(self, *, user_id, now=None):
        now = now or datetime.now(UTC)
        return [
            r
            for r in self.records.values()
            if r.user_id == user_id
            and r.revoked_at is None
            and r.rotated_at is None
            and r.expires_at > now
        ]


async def _seed_user(
    users: FakeUsers,
    creds: FakeCredentials,
    *,
    email: str = "ada@example.com",
    password: str = _PW,
    display_name: str = "Ada",
    role: str = "user",
):
    user = await users.create(email=email, display_name=display_name, role=role)
    await creds.create(user_id=user.user_id, password_hash=hash_password(password))
    return user


def _make(mfa=None):
    users = FakeUsers()
    creds = FakeCredentials()
    tokens = FakeRefreshTokens()
    svc = AuthService(users=users, credentials=creds, refresh_tokens=tokens, mfa=mfa)
    return svc, users, creds, tokens


# --- login ---


async def test_login_success_issues_tokens():
    svc, users, creds, tokens = _make()
    user = await _seed_user(users, creds, email="frank@example.com")
    logged_user, pair = await _do_login(svc, email="FRANK@Example.com", password=_PW)
    assert logged_user.user_id == user.user_id
    assert decode_access_token(pair.access_token) == user.user_id
    assert pair.refresh_token
    assert len(tokens.records) == 1


async def test_login_unknown_and_malformed_email_uniform_401():
    svc, *_ = _make()
    for bad in ("ghost@example.com", "not-an-email", ""):
        with pytest.raises(AuthenticationError, match="邮箱或密码错误"):
            await svc.login(email=bad, password=_PW)


async def test_login_lockout_after_five_failures():
    svc, users, creds, _tokens = _make()
    await _seed_user(users, creds, email="lock@example.com")
    for _ in range(4):
        with pytest.raises(AuthenticationError):
            await svc.login(email="lock@example.com", password="wrong")
    with pytest.raises(AccountLockedError):
        await svc.login(email="lock@example.com", password="wrong")
    # Even right password is refused while locked.
    with pytest.raises(AccountLockedError):
        await svc.login(email="lock@example.com", password=_PW)


async def test_admin_product_platform_isolation():
    svc, users, creds, _tokens = _make()
    await _seed_user(users, creds, email="admin@example.com", role="admin")
    await _seed_user(users, creds, email="user@example.com", role="user")

    with pytest.raises(AdminProductForbiddenError):
        await svc.login(email="admin@example.com", password=_PW, platform="desktop")
    with pytest.raises(AuthenticationError):
        await svc.login(email="user@example.com", password=_PW, platform="admin")


async def test_admin_mfa_login_flow(monkeypatch):
    monkeypatch.setattr(settings, "admin_mfa_required", True)

    class _FakeMfa:
        async def is_enrolled(self, _user_id):
            return True

        async def verify_code(self, *, user_id, code):
            return code == "123456"

        async def verify_recovery_code(self, *, user_id, code):
            return False

    svc, users, creds, _tokens = _make(mfa=_FakeMfa())
    admin = await _seed_user(users, creds, email="boss@example.com", role="admin")
    first = await svc.login(email="boss@example.com", password=_PW, platform="admin")
    assert first.mfa_required is True and first.pending_token and first.tokens is None

    user, pair = await svc.complete_mfa_login(
        pending_token=first.pending_token, code="123456"
    )
    assert user.user_id == admin.user_id
    uid, aud = decode_access_token_claims(pair.access_token)
    assert uid == admin.user_id and aud == "admin"
    assert decode_access_token_mfa_verified(pair.access_token) is True


# --- refresh / logout / sessions ---


async def test_refresh_rotates_and_detects_reuse():
    svc, users, creds, tokens = _make()
    await _seed_user(users, creds, email="rot@example.com")
    _u, pair1 = await _do_login(svc, email="rot@example.com", password=_PW)
    pair2 = await svc.refresh(refresh_token=pair1.refresh_token)
    assert pair2.refresh_token != pair1.refresh_token

    # Push rotation timestamp past grace window → replay revokes family.
    old_rec = await tokens.get_by_hash(hash_refresh_token(pair1.refresh_token))
    old_rec.rotated_at = datetime.now(UTC) - timedelta(seconds=30)
    with pytest.raises(AuthenticationError, match="reuse"):
        await svc.refresh(refresh_token=pair1.refresh_token)
    assert all(r.revoked_at is not None for r in tokens.records.values())


async def test_refresh_enforces_family_ceiling():
    svc, users, creds, tokens = _make()
    await _seed_user(users, creds, email="ceil@example.com")
    _u, pair = await _do_login(svc, email="ceil@example.com", password=_PW)
    rec = await tokens.get_by_hash(hash_refresh_token(pair.refresh_token))
    rec.family_started_at = datetime.now(UTC) - timedelta(days=settings.refresh_family_max_days + 1)
    with pytest.raises(AuthenticationError, match="expired"):
        await svc.refresh(refresh_token=pair.refresh_token)


async def test_logout_and_revoke_other_sessions():
    svc, users, creds, tokens = _make()
    user = await _seed_user(users, creds, email="multi@example.com")
    _u, p1 = await _do_login(
        svc,
        email="multi@example.com",
        password=_PW,
        meta=SessionMeta(platform="desktop", ip="1.1.1.1"),
    )
    _u, p2 = await _do_login(
        svc,
        email="multi@example.com",
        password=_PW,
        meta=SessionMeta(platform="web", ip="2.2.2.2"),
    )
    sessions = await svc.list_sessions(user_id=user.user_id)
    assert len(sessions) == 2

    rec1 = await tokens.get_by_hash(hash_refresh_token(p1.refresh_token))
    await svc.revoke_other_sessions(user_id=user.user_id, current_family=rec1.token_family)
    remaining = await svc.list_sessions(user_id=user.user_id)
    assert [s.id for s in remaining] == [rec1.token_family]

    await svc.logout(refresh_token=p1.refresh_token)
    assert await svc.list_sessions(user_id=user.user_id) == []


# --- profile / password / delete ---


async def test_update_profile_display_name():
    svc, users, creds, _tokens = _make()
    user = await _seed_user(users, creds, email="prof@example.com", display_name="Old")
    updated = await svc.update_profile(user_id=user.user_id, display_name="  New Name ")
    assert updated.display_name == "New Name"
    with pytest.raises(ValidationError, match="昵称不能为空"):
        await svc.update_profile(user_id=user.user_id, display_name="   ")


async def test_change_password_revokes_others_and_issues_new_pair():
    svc, users, creds, tokens = _make()
    user = await _seed_user(users, creds, email="pw@example.com")
    _u, p1 = await _do_login(svc, email="pw@example.com", password=_PW)
    new_pair = await svc.change_password(
        user_id=user.user_id,
        current_password=_PW,
        new_password="newpassword123",
        audience="product",
    )
    old_rec = await tokens.get_by_hash(hash_refresh_token(p1.refresh_token))
    assert old_rec.revoked_at is not None
    new_rec = await tokens.get_by_hash(hash_refresh_token(new_pair.refresh_token))
    assert new_rec is not None and new_rec.revoked_at is None
    stored = await creds.get_by_user_id(user.user_id)
    assert verify_password("newpassword123", stored.password_hash)


async def test_delete_account_anonymizes_email_and_revokes_sessions():
    svc, users, creds, tokens = _make()
    user = await _seed_user(users, creds, email="bye@example.com")
    await _do_login(svc, email="bye@example.com", password=_PW)
    with pytest.raises(AuthenticationError):
        await svc.delete_account(user_id=user.user_id, password="wrong")

    await svc.delete_account(user_id=user.user_id, password=_PW)
    gone = await users.get_by_id(user.user_id)
    assert gone.deleted_at is not None
    assert gone.status == "disabled"
    assert gone.email == f"deleted_{user.user_id}@deleted.invalid"
    assert await users.get_by_email("bye@example.com") is None
    assert all(r.revoked_at is not None for r in tokens.records.values())


# --- admin ops ---


async def test_admin_set_password_clears_lockout_and_revokes_sessions():
    svc, users, creds, tokens = _make()
    user = await _seed_user(users, creds, email="target@example.com")
    await _do_login(svc, email="target@example.com", password=_PW)
    await creds.increment_failure(
        user.user_id, max_attempts=1, lock_until=datetime.now(UTC) + timedelta(minutes=10)
    )
    await svc.admin_set_password(user_id=user.user_id, new_password="operatorpass99")
    stored = await creds.get_by_user_id(user.user_id)
    assert verify_password("operatorpass99", stored.password_hash)
    assert stored.failed_attempts == 0 and stored.locked_until is None
    assert all(r.revoked_at is not None for r in tokens.records.values())


async def test_admin_delete_account_guards_self_and_anonymizes():
    svc, users, creds, _tokens = _make()
    admin = await _seed_user(users, creds, email="op@example.com", role="admin")
    victim = await _seed_user(users, creds, email="victim@example.com")

    with pytest.raises(ValidationError, match="不能注销自己"):
        await svc.admin_delete_account(actor_id=admin.user_id, user_id=admin.user_id)
    with pytest.raises(NotFoundError):
        await svc.admin_delete_account(actor_id=admin.user_id, user_id=new_id())

    deleted = await svc.admin_delete_account(actor_id=admin.user_id, user_id=victim.user_id)
    assert deleted.deleted_at is not None
    assert deleted.email == f"deleted_{victim.user_id}@deleted.invalid"
