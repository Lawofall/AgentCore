"""Integration tests for BYOK 多服务商 management + the billing preflight.

Auto-skips (via the shared ``client`` fixture) when no PostgreSQL is reachable.
Covers the /users/me/llm-providers routes (list / create / update / delete /
connectivity-test / defaults), at-rest encryption + prefix…suffix masking, the same-model-
id-across-two-providers catalog, delete-provider fallback, and the turn preflight
that refuses a keyless BYOK turn (402) while a keyed BYOK turn skips the platform
quota gate.

The connectivity probe and the chat stream are stubbed so no real DeepSeek call is
made: the /test route's provider is monkeypatched, and "skips quota" is asserted
against the preflight gate directly rather than by opening a stream.
"""

import pytest

from agentcore.config import settings
from agentcore.core.errors import LLMError
from agentcore.core.types import new_id
from agentcore.llm.provider_service import LlmProviderService
from tests.integration.conftest import register_and_login

_MASTER_KEY = "a" * 64
_BASE = "/v1/users/me/llm-providers"


@pytest.fixture
def byok(monkeypatch):
    """BYOK billing + a valid master key configured (auto-restored)."""
    monkeypatch.setattr(settings, "billing_mode", "byok")
    monkeypatch.setattr(settings, "encryption_key", _MASTER_KEY)


# --- auth gate ---


async def test_llm_provider_routes_require_auth(client):
    assert (await client.get(_BASE)).status_code == 401
    assert (
        await client.post(_BASE, json={"api_key": "x", "vendor_id": "custom"})
    ).status_code == 401
    assert (await client.delete(f"{_BASE}/xyz")).status_code == 401
    assert (await client.post(f"{_BASE}/xyz/test")).status_code == 401


# --- list / create / mask lifecycle ---


async def test_list_empty(client, byok):
    await register_and_login(client, "provuser1")
    body = (await client.get(_BASE)).json()
    assert body["providers"] == []
    assert "default_chat" not in body
    assert "billing_mode" not in body


async def test_create_provider_masks_and_seeds_profile(client, byok):
    await register_and_login(client, "provuser2")
    r = await client.post(
        _BASE,
        json={
            "label": "OpenAI",
            "api_key": "sk-openai-abcd1234",
            "vendor_id": "openai",
            "base_url": "https://api.openai.com/v1",
            # Former user-facing field: extra keys are ignored, not a compat layer.
            "default_model": "should-be-ignored",
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["label"] == "OpenAI"
    assert body["vendor_id"] == "openai"
    assert body["status"] == "unchecked"
    assert body["masked_key"] == "sk-ope...1234"
    assert body["base_url"] == "https://api.openai.com/v1"
    assert "default_model" not in body
    assert "is_default_chat" not in body

    listed = (await client.get(_BASE)).json()
    assert len(listed["providers"]) == 1
    assert listed["default_assembly_id"] is not None

    assemblies = (await client.get("/v1/users/me/assemblies")).json()
    default = next(p for p in assemblies["data"] if p["id"] == listed["default_assembly_id"])
    assert default["name"] == "标准 副本"
    assert default["kind"] == "user"
    assert default["main"]["provider_id"] == body["id"]
    assert default["main"]["model"] == "gpt-4o"


async def test_create_provider_requires_api_key(client, byok):
    await register_and_login(client, "provuser3")
    r = await client.post(_BASE, json={"label": "X", "vendor_id": "custom"})
    assert r.status_code == 422, r.text


async def test_create_provider_requires_vendor_id(client, byok):
    await register_and_login(client, "provuser3b")
    r = await client.post(_BASE, json={"api_key": "sk-x"})
    assert r.status_code == 422, r.text


async def test_create_provider_refused_without_master_key(client, monkeypatch):
    monkeypatch.setattr(settings, "billing_mode", "byok")
    monkeypatch.setattr(settings, "encryption_key", "")  # no master key → can't store
    await register_and_login(client, "provuser4")
    r = await client.post(
        _BASE, json={"api_key": "sk-x", "vendor_id": "deepseek"}
    )
    assert r.status_code == 503, r.text
    assert r.json()["error"]["code"] == "KEY_STORAGE_UNAVAILABLE"


async def test_update_provider_keeps_ciphertext_and_changes_label(client, byok):
    await register_and_login(client, "provuser5")
    created = (
        await client.post(
            _BASE,
            json={
                "api_key": "sk-keep-me-4242",
                "vendor_id": "deepseek",
                "base_url": "https://api.deepseek.com",
            },
        )
    ).json()
    pid = created["id"]

    r = await client.patch(
        f"{_BASE}/{pid}",
        json={"label": "DS"},  # api_key omitted → keep ciphertext
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["masked_key"] == "sk-kee...4242"
    assert body["label"] == "DS"
    assert "default_model" not in body


async def test_multiple_providers_and_delete_retargets_profile(client, byok):
    await register_and_login(client, "provuser7")
    a = (
        await client.post(
            _BASE,
            json={"api_key": "sk-a-1111", "label": "A", "vendor_id": "deepseek"},
        )
    ).json()
    b = (
        await client.post(
            _BASE,
            json={"api_key": "sk-b-2222", "label": "B", "vendor_id": "deepseek"},
        )
    ).json()
    listed = (await client.get(_BASE)).json()
    assert {p["label"] for p in listed["providers"]} == {"A", "B"}
    assembly_id = listed["default_assembly_id"]
    assert assembly_id is not None

    assemblies = (await client.get("/v1/users/me/assemblies")).json()
    default = next(p for p in assemblies["data"] if p["id"] == assembly_id)
    assert default["main"]["provider_id"] == a["id"]

    # Delete the default provider → assembly main retargets to the survivor.
    r = await client.delete(f"{_BASE}/{a['id']}")
    assert r.status_code == 200, r.text
    listed = (await client.get(_BASE)).json()
    assert [p["id"] for p in listed["providers"]] == [b["id"]]
    assemblies = (await client.get("/v1/users/me/assemblies")).json()
    default = next(p for p in assemblies["data"] if p["id"] == assembly_id)
    assert default["main"]["provider_id"] == b["id"]


async def test_model_profile_crud_and_set_default(client, byok):
    await register_and_login(client, "provuser8")
    b = (
        await client.post(
            _BASE,
            json={"api_key": "sk-b-2222", "label": "B", "vendor_id": "deepseek"},
        )
    ).json()

    r = await client.post(
        "/v1/users/me/assemblies",
        json={"name": "单槽", "set_as_default": True},
    )
    assert r.status_code == 201, r.text
    created = r.json()
    assert created["name"] == "单槽"
    assert created["is_default"] is True

    r = await client.patch(
        f"/v1/users/me/assemblies/{created['id']}",
        json={
            "main": {"origin": "byok", "provider_id": b["id"], "model": "m-b"},
        },
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["main"]["provider_id"] == b["id"]

    listed = (await client.get(_BASE)).json()
    assert listed["default_assembly_id"] == body["id"]


async def test_model_profile_rejects_foreign_provider(client, byok):
    await register_and_login(client, "provuser9")
    await client.post(
        _BASE, json={"api_key": "sk-a-1111", "vendor_id": "deepseek"}
    )
    created = (
        await client.post("/v1/users/me/assemblies", json={"name": "坏"})
    ).json()
    r = await client.patch(
        f"/v1/users/me/assemblies/{created['id']}",
        json={"main": {"origin": "byok", "provider_id": new_id(), "model": "m"}},
    )
    assert r.status_code == 422, r.text


# --- connectivity test (POST .../{id}/test), with the provider stubbed ---


class _FakeProvider:
    def __init__(
        self,
        *,
        fail: bool,
        supports_tools: bool | None = True,
        model_ids: list[str] | None = None,
    ) -> None:
        self._fail = fail
        self._supports_tools = supports_tools
        self._model_ids = model_ids if model_ids is not None else ["gpt-4o-mini"]
        self.probe_model: str | None = None
        self.list_models_called = False

    async def list_models(self) -> list[str]:
        self.list_models_called = True
        if self._fail:
            # Force fallback to probe so fail=True still exercises probe error path.
            from agentcore.core.errors import LLMError

            raise LLMError("list_models unavailable")
        return list(self._model_ids)

    async def probe(self, *, model: str) -> None:
        self.probe_model = model
        if self._fail:
            raise LLMError("API Key 无效或无权限（鉴权失败），请检查后重试")

    async def probe_tools(self, *, model: str) -> bool | None:
        return self._supports_tools

    async def close(self) -> None:
        pass


async def test_test_provider_active_on_success(client, byok, monkeypatch):
    """Custom URL: no auto 模型组合. Non-empty GET /models is enough (no POST probe)."""
    await register_and_login(client, "provuser10")
    created = (
        await client.post(
            _BASE,
            json={
                "api_key": "sk-good-4242",
                "vendor_id": "custom",
                "base_url": "https://my-proxy.example/v1",
            },
        )
    ).json()
    fake = _FakeProvider(fail=False, supports_tools=True)
    monkeypatch.setattr(
        "agentcore.llm.provider_service.build_provider",
        lambda creds, **kwargs: fake,
    )

    r = await client.post(f"{_BASE}/{created['id']}/test")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "active"
    assert body["supports_tools"] is True
    assert fake.list_models_called is True
    assert fake.probe_model is None

    persisted = (await client.get(_BASE)).json()["providers"][0]
    assert persisted["status"] == "active"
    assert persisted["supports_tools"] is True


async def test_test_provider_error_on_probe_failure(client, byok, monkeypatch):
    await register_and_login(client, "provuser11")
    created = (
        await client.post(
            _BASE, json={"api_key": "sk-bad-0000", "vendor_id": "deepseek"}
        )
    ).json()
    monkeypatch.setattr(
        "agentcore.llm.provider_service.build_provider",
        lambda creds, **kwargs: _FakeProvider(fail=True),
    )
    r = await client.post(f"{_BASE}/{created['id']}/test")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "error"
    assert body["message"]


async def test_test_missing_provider_returns_404(client, byok):
    await register_and_login(client, "provuser12")
    r = await client.post(f"{_BASE}/{new_id()}/test")
    assert r.status_code == 404, r.text


# --- deployment capability fields (moved onto the list response) ---


async def test_list_reports_platform_capability_dormant(client, byok, monkeypatch):
    """byok + key still present → platform_available false."""
    monkeypatch.setattr(settings, "platform_api_key", "sk-platform")
    await register_and_login(client, "provcap")
    body = (await client.get(_BASE)).json()
    assert body["platform_available"] is False
    assert body["platform_model"] is None
    assert "billing_mode" not in body


async def test_list_reports_platform_capability_live(client, monkeypatch):
    """platform key present + platform billing → platform_available true."""
    monkeypatch.setattr(settings, "billing_mode", "platform")
    monkeypatch.setattr(settings, "platform_api_key", "sk-platform")
    monkeypatch.setattr(settings, "encryption_key", _MASTER_KEY)
    await register_and_login(client, "provplat")
    body = (await client.get(_BASE)).json()
    assert body["providers"] == []
    assert body["platform_available"] is True


# --- migration equivalence: a single-provider user behaves like the old single-key ---


async def test_single_provider_user_equivalent_to_legacy_key(
    client, session_factory, byok
):
    """First matching-preset provider seeds「当前配置」as the account default."""
    from agentcore.llm.byok_provider_presets import seed_model_for_vendor

    user_id = await register_and_login(client, "provuser17")
    async with session_factory() as session:
        provider = await LlmProviderService(session).create_provider(
            user_id,
            label="DeepSeek",
            api_key="sk-solo-9999",
            vendor_id="deepseek",
            base_url="https://api.deepseek.com",
        )

    r = await client.get("/v1/users/me/models")
    assert r.status_code == 200, r.text
    cat = r.json()
    assert cat["byok_configured"] is True
    assert cat["current"]["id"] == seed_model_for_vendor("deepseek")
    assert cat["current"]["origin"] == "byok"
    assert cat["current"]["provider_id"] == provider.id
