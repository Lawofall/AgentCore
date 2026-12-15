"""JWT access and MFA-pending tokens (python-jose)."""

from datetime import UTC, datetime, timedelta
from typing import Literal

from jose import JWTError, jwt

from agentcore.config import settings
from agentcore.core.errors import AuthenticationError

_JWT_ALGORITHM = "HS256"

TokenAudience = Literal["product", "admin"]
AccessTokenClaims = tuple[str, TokenAudience]
MfaPendingClaims = tuple[str, TokenAudience]


def create_access_token(
    user_id: str,
    *,
    audience: TokenAudience,
    family: str | None = None,
    mfa_verified: bool = False,
    expires_delta: timedelta | None = None,
) -> str:
    """Mint a short-lived access JWT carrying ``user_id`` as the subject.

    ``family`` (claim ``fam``) binds the access token to its refresh-token family
    so revoke-others keeps the current device.

    ``mfa_verified`` (claim ``mfa``) proves this session completed admin MFA; set
    only after ``complete_mfa_login`` (or a refresh of such a family).
    """
    now = datetime.now(UTC)
    expire = now + (expires_delta or timedelta(minutes=settings.jwt_access_token_expire_minutes))
    claims: dict = {
        "sub": user_id,
        "type": "access",
        "session": audience,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    if family is not None:
        claims["fam"] = family
    if mfa_verified:
        claims["mfa"] = True
    return jwt.encode(claims, settings.jwt_secret_key, algorithm=_JWT_ALGORITHM)


def decode_access_token(token: str) -> str:
    """Return the subject (user_id) of a valid access token."""
    user_id, _aud = decode_access_token_claims(token)
    return user_id


def decode_access_token_claims(token: str) -> AccessTokenClaims:
    """Return ``(user_id, audience)`` from a valid access token."""
    claims = _decode_access_claims(token)
    return claims["sub"], claims["session"]


def decode_access_token_family(token: str) -> str | None:
    """Return the ``fam`` claim if present."""
    claims = _decode_access_claims(token)
    fam = claims.get("fam")
    return fam if isinstance(fam, str) and fam else None


def decode_access_token_mfa_verified(token: str) -> bool:
    """Return whether the access token carries ``mfa: true`` (admin MFA session proof)."""
    claims = _decode_access_claims(token)
    return claims.get("mfa") is True


def _decode_access_claims(token: str) -> dict:
    try:
        claims = jwt.decode(token, settings.jwt_secret_key, algorithms=[_JWT_ALGORITHM])
    except JWTError as exc:
        raise AuthenticationError("Invalid or expired token") from exc

    if claims.get("type") != "access":
        raise AuthenticationError("Wrong token type")
    sub = claims.get("sub")
    if not sub:
        raise AuthenticationError("Token missing subject")
    aud = claims.get("session")
    if aud not in ("product", "admin"):
        raise AuthenticationError("Token missing session audience")
    return claims


def create_mfa_pending_token(
    user_id: str,
    *,
    audience: TokenAudience,
    expires_delta: timedelta | None = None,
) -> str:
    """Short-lived token gating the second login factor (password already verified)."""
    now = datetime.now(UTC)
    expire = now + (expires_delta or timedelta(minutes=5))
    claims = {
        "sub": user_id,
        "type": "mfa_pending",
        "session": audience,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    return jwt.encode(claims, settings.jwt_secret_key, algorithm=_JWT_ALGORITHM)


def decode_mfa_pending_token(token: str) -> MfaPendingClaims:
    """Return ``(user_id, audience)`` from a valid MFA-pending token."""
    try:
        claims = jwt.decode(token, settings.jwt_secret_key, algorithms=[_JWT_ALGORITHM])
    except JWTError as exc:
        raise AuthenticationError("Invalid or expired MFA session") from exc

    if claims.get("type") != "mfa_pending":
        raise AuthenticationError("Wrong token type")
    sub = claims.get("sub")
    if not sub:
        raise AuthenticationError("Token missing subject")
    aud = claims.get("session")
    if aud not in ("product", "admin"):
        raise AuthenticationError("Token missing session audience")
    return sub, aud
