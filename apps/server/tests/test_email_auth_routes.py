"""HTTP-level and schema checks that do not need PostgreSQL."""

import pytest
from httpx import ASGITransport, AsyncClient

from agentcore.api.schemas.auth import RegisterSendCodeRequest, RegisterVerifyRequest
from agentcore.main import app


@pytest.mark.asyncio
async def test_legacy_register_route_is_removed():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://t") as client:
        r = await client.post(
            "/v1/auth/register",
            json={"email": "gone@example.com", "password": "password123"},
        )
    assert r.status_code == 404


def test_register_send_code_takes_email_only():
    body = RegisterSendCodeRequest.model_validate(
        {
            "email": "ada@example.com",
            "password": "password123",
            "display_name": "Ada",
        }
    )
    assert body.model_dump() == {"email": "ada@example.com"}


def test_register_verify_accepts_password_and_optional_display_name():
    body = RegisterVerifyRequest.model_validate(
        {
            "email": "ada@example.com",
            "code": "123456",
            "password": "password123",
            "display_name": "Ada",
        }
    )
    assert body.password == "password123"
    assert body.display_name == "Ada"
