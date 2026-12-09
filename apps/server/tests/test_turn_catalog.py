"""Turn catalog: ticketed sidecar reads GET /v1/account/models; same-model skips it."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from agentcore.account.credentials import (
    AccountCloudError,
    AccountCredentials,
    account_credentials_scope,
)
from agentcore.api.routes.model_catalog import to_model_catalog_response
from agentcore.llm.catalog import ModelCatalog, ModelCatalogCurrent, ModelCatalogEntry
from agentcore.llm.turn_catalog import (
    DELEGATE_CATALOG_UNAVAILABLE,
    TurnCatalogUnavailableError,
    catalog_from_wire,
    load_turn_model_catalog,
)


def _entry(
    model_id: str, *, origin: str = "platform", provider_id: str | None = None
) -> ModelCatalogEntry:
    return ModelCatalogEntry(
        id=model_id,
        origin=origin,  # type: ignore[arg-type]
        display_name=model_id,
        vendor="v",
        available=True,
        provider_id=provider_id,
    )


def _catalog(*rows: ModelCatalogEntry) -> ModelCatalog:
    current = rows[0]
    return ModelCatalog(
        current=ModelCatalogCurrent(
            id=current.id, origin=current.origin, provider_id=current.provider_id
        ),
        byok_configured=any(row.origin == "byok" for row in rows),
        models=list(rows),
    )


def _creds() -> AccountCredentials:
    return AccountCredentials(api_key="acct-tok", base_url="https://example.test/v1/account")


def test_catalog_from_wire_roundtrip() -> None:
    catalog = _catalog(_entry("plat-a"), _entry("plat-b"))
    restored = catalog_from_wire(to_model_catalog_response(catalog).model_dump())
    assert [row.id for row in restored.models] == ["plat-a", "plat-b"]
    assert restored.current.id == "plat-a"
    assert restored.models[0].origin == "platform"
    assert restored.models[0].available is True


@pytest.mark.asyncio
async def test_ticketed_turn_loads_catalog_over_http_not_postgres(monkeypatch) -> None:
    catalog = _catalog(_entry("plat-a"))
    payload = to_model_catalog_response(catalog).model_dump()

    async def fake_list(creds: AccountCredentials) -> dict:
        assert creds.api_key == "acct-tok"
        return payload

    def boom() -> None:
        raise AssertionError("local postgres")

    monkeypatch.setattr("agentcore.account.credentials.cloud_list_models", fake_list)
    monkeypatch.setattr("agentcore.db.base.async_session_factory", boom)
    with account_credentials_scope(_creds()):
        loaded = await load_turn_model_catalog("user-1")
    assert loaded.models[0].id == "plat-a"


@pytest.mark.asyncio
async def test_ticketed_http_failure_does_not_open_postgres(monkeypatch) -> None:
    async def fake_list(_creds: AccountCredentials) -> dict:
        raise AccountCloudError("down")

    def boom() -> None:
        raise AssertionError("local postgres")

    monkeypatch.setattr("agentcore.account.credentials.cloud_list_models", fake_list)
    monkeypatch.setattr("agentcore.db.base.async_session_factory", boom)
    with (
        account_credentials_scope(_creds()),
        pytest.raises(TurnCatalogUnavailableError, match="account_http"),
    ):
        await load_turn_model_catalog("user-1")


@pytest.mark.asyncio
async def test_list_account_models_uses_resolver(monkeypatch) -> None:
    from agentcore.api.routes.account import list_account_models

    catalog = _catalog(_entry("plat-a"))

    async def resolve(session: object, user_id: str, **_kwargs) -> ModelCatalog:
        assert session == "db"
        assert user_id == "u-1"
        return catalog

    class _Users:
        async def hidden_model_refs(self, _user_id: str) -> tuple[str, ...]:
            return ()

        async def enabled_model_refs(self, _user_id: str) -> tuple[str, ...]:
            return ()

        async def model_display_names(self, _user_id: str) -> dict[str, str]:
            return {}

        async def composer_model_override(self, _user_id: str) -> dict | None:
            return None

        async def vision_accept_refs(self, _user_id: str) -> tuple[str, ...]:
            return ()

    monkeypatch.setattr("agentcore.llm.catalog.resolve_model_catalog", resolve)
    monkeypatch.setattr(
        "agentcore.db.repositories.UserRepository",
        lambda _session: _Users(),
    )
    resp = await list_account_models(SimpleNamespace(user_id="u-1"), "db")  # type: ignore[arg-type]
    assert resp.models[0].id == "plat-a"
    assert resp.enabled_refs == []
