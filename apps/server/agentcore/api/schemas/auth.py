"""Auth and profile request/response schemas."""

from datetime import datetime
from typing import TYPE_CHECKING, Literal

from pydantic import BaseModel, Field

if TYPE_CHECKING:
    from agentcore.db.models import User


class RegisterSendCodeRequest(BaseModel):
    """Public signup step 1: prove inbox ownership."""

    email: str = Field(..., min_length=3, max_length=255)


class RegisterVerifyRequest(BaseModel):
    """Public signup step 2: verify inbox code and create the account."""

    email: str = Field(..., min_length=3, max_length=255)
    code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    password: str = Field(..., min_length=8, max_length=256)
    display_name: str | None = Field(None, max_length=200)


class PasswordForgotRequest(BaseModel):
    # min_length=1 so a junk shape still hits the 202 anti-enumeration path.
    email: str = Field(..., min_length=1, max_length=255)


class PasswordResetRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(..., min_length=8, max_length=256)


class EmailCodeAcceptedResponse(BaseModel):
    """202 body for send-code paths (register / password-forgot)."""

    status: Literal["accepted"] = "accepted"
    expires_in: int = Field(..., description="Code TTL in seconds")


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=1, max_length=255)
    password: str = Field(..., min_length=1, max_length=256)


class LoginMfaRequest(BaseModel):
    pending_token: str = Field(..., min_length=1, max_length=2048)
    code: str | None = Field(None, min_length=6, max_length=8)
    recovery_code: str | None = Field(None, min_length=8, max_length=16)


class LoginResponse(BaseModel):
    """Cookie/bearer login outcome — MFA may defer token issuance."""

    user: "UserResponse | None" = None
    mfa_required: bool = False
    pending_token: str | None = None
    mfa_setup_required: bool = False


class MfaSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str


class MfaConfirmRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=8)


class MfaConfirmResponse(BaseModel):
    recovery_codes: list[str]


class MfaStatusResponse(BaseModel):
    enrolled: bool
    required: bool = True


class ChangePasswordRequest(BaseModel):
    """Self-service password change (修改密码)."""

    current_password: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=8, max_length=256)


class UpdateProfileRequest(BaseModel):
    """Patch the signed-in user's display name (昵称)."""

    display_name: str | None = Field(None, max_length=200)


class DeleteAccountRequest(BaseModel):
    """Self-service account deletion (注销账户)."""

    password: str = Field(..., min_length=1, max_length=256)


class UserResponse(BaseModel):
    id: str
    email: str
    display_name: str
    role: str
    created_at: datetime

    @classmethod
    def from_user(cls, user: "User") -> "UserResponse":
        """Build the API view of a user row (the single source for this mapping)."""
        return cls(
            id=user.user_id,
            email=user.email,
            display_name=user.display_name,
            role=user.role,
            created_at=user.created_at,
        )


class TokenResponse(BaseModel):
    """Bearer-token bundle for non-cookie clients (mobile Capacitor shell)."""

    access_token: str
    refresh_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    refresh_expires_in: int | None = None
    user: UserResponse | None = None


class TokenRefreshRequest(BaseModel):
    """Rotate a bearer client's token pair (refresh token in the body)."""

    refresh_token: str = Field(..., min_length=1, max_length=512)


class SessionSummary(BaseModel):
    """One active login session (refresh-token family), shown in admin drill-down."""

    id: str  # token_family
    platform: str | None = None
    ip: str | None = None
    created_at: datetime
    last_used_at: datetime
    current: bool = False


class TokenRevokeRequest(BaseModel):
    """Bearer-client logout: revoke the presented refresh token's whole family."""

    refresh_token: str = Field(..., min_length=1, max_length=512)
