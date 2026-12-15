"""Credential resolution + profile-expand consumption for every LLM call site.

BYOK is a **list of providers** (``user_llm_providers``). Account / conversation
select a **model combination profile**; this module expands via
:class:`~agentcore.llm.model_profiles.LlmModelProfileService` (derived query layer)
then resolves upstream credentials. Model **metadata / 上架** live in
:mod:`agentcore.llm.catalog` (+ :mod:`agentcore.llm.model_metadata`) — not here.

Scope: credentials, decrypt, platform key wiring, and expand→creds helpers.
Strategy (purpose→model priority, turn profiles, model×params pairing) lives in
:mod:`agentcore.llm.model_selection` — this module keeps thin re-exports for
call-site / test compatibility.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from agentcore.db.models import UserLlmProvider

from agentcore.config import settings
from agentcore.core.logging import get_logger
from agentcore.llm.byok_provider_presets import (
    canonicalize_byok_api_root,
    seed_model_for_vendor,
)
from agentcore.llm.credentials import LLMCredentials, derive_platform_credential_id

logger = get_logger(__name__)

ProviderPurpose = Literal["user_facing", "platform_internal"]
ModelPurpose = str  # chat | title | compaction | file.rewrite | ...
ModelOrigin = Literal["byok", "platform"]

__all__ = [
    "ModelConfig",
    "ModelOrigin",
    "ModelSelection",
    "ProviderPurpose",
    "platform_llm_credentials",
    "resolve_account_default_model",
    "resolve_background_user_fallback",
    "resolve_conversation_model_selection",
    "resolve_credentials",
    "resolve_model_config",
    "resolve_provider_credentials",
    "resolve_turn_model",
    "resolve_user_chat_model",
    "resolve_user_llm_credentials",
    "list_user_providers",
    "user_has_provider",
]


@dataclass(frozen=True)
class ModelSelection:
    model: str
    origin: ModelOrigin
    # The BYOK provider this selection runs on (None for platform / keyless).
    provider_id: str | None = None


@dataclass(frozen=True)
class ModelConfig:
    model: str
    base_url: str
    api_key: str
    source: Literal["platform", "byok"]
    purpose: str
    background_model: str | None = None
    provider_id: str | None = None
    # BYOK ``user_llm_providers.label`` — preserved across ModelConfig ↔ credentials hops.
    label: str | None = None


def _encryptor():
    from agentcore.security.keys import KeyEncryptor

    if not settings.encryption_key:
        return None
    try:
        return KeyEncryptor(settings.encryption_key)
    except ValueError:
        # Malformed master key must not 500 chat / catalog paths — degrade like
        # a missing key (provider_service raises KeyStorageUnavailableError on write).
        logger.error("byok.key_malformed")
        return None


def platform_llm_credentials(model: str | None = None) -> LLMCredentials | None:
    """Platform upstream credentials — one operator key for every platform model.

    ``model`` only picks the carrier's default model; credentials do not vary by
    model. Returns ``None`` when ``PLATFORM_API_KEY`` is unset (platform path
    unavailable → callers refuse or fall back to BYOK).
    """
    api_key = settings.platform_api_key.strip()
    if not api_key:
        return None
    base_url = (settings.platform_base_url or "").strip()
    return LLMCredentials(
        api_key=api_key,
        base_url=base_url,
        default_model=model or settings.platform_model,
        source="platform",
        platform_credential_id=derive_platform_credential_id(api_key, base_url) or None,
    )


# --- provider row helpers ----------------------------------------------------


def _credentials_from_provider(row: UserLlmProvider, api_key: str) -> LLMCredentials:
    label = (row.label or "").strip() or None
    vendor_id = (getattr(row, "vendor_id", None) or "").strip() or "custom"
    return LLMCredentials(
        api_key=api_key,
        base_url=canonicalize_byok_api_root(
            row.base_url or settings.platform_base_url
        ),
        default_model=seed_model_for_vendor(vendor_id),
        source="user",
        provider_id=row.id,
        label=label,
        vendor_id=vendor_id,
    )


def _decrypt_provider(row: UserLlmProvider, user_id: str) -> LLMCredentials | None:
    """Decrypt a provider row's key into ``LLMCredentials`` (None on any failure)."""
    if not row.api_key_enc:
        return None
    enc = _encryptor()
    if enc is None:
        return None
    try:
        api_key = enc.decrypt(row.api_key_enc).decode()
    except Exception as e:  # noqa: BLE001 — corrupt cipher / rotated master key degrades to None
        logger.warning("byok.decrypt_failed", user_id=user_id, provider_id=row.id, error=str(e))
        return None
    return _credentials_from_provider(row, api_key)


async def _load_provider(
    session: AsyncSession, user_id: str, provider_id: str | None
) -> UserLlmProvider | None:
    """Owner-scoped provider fetch by id (None for a missing / non-owned / dangling id)."""
    if not provider_id:
        return None
    from agentcore.db.repositories import UserLlmProviderRepository

    return await UserLlmProviderRepository(session).get(provider_id, user_id=user_id)


async def _default_chat_provider_row(
    session: AsyncSession, user_id: str, *, user=None
) -> UserLlmProvider | None:
    """The account's default BYOK provider row for chat (profile main → first provider).

    Used as a low-level fallback when expanding slots / decrypting without a full
    profile walk. Prefer ``resolve_account_default_model`` for turn selection.
    """
    from agentcore.db.repositories import (
        LlmModelProfileRepository,
        UserLlmProviderRepository,
        UserRepository,
    )

    repo = UserLlmProviderRepository(session)
    if user is None:
        user = await UserRepository(session).get_by_id(user_id)
    assembly_id = getattr(user, "default_assembly_id", None) if user is not None else None
    if assembly_id:
        row_assembly = await LlmModelProfileRepository(session).get(
            assembly_id, user_id=user_id
        )
        if (
            row_assembly is not None
            and row_assembly.main_origin == "byok"
            and row_assembly.main_provider_id
        ):
            row = await repo.get(row_assembly.main_provider_id, user_id=user_id)
            if row is not None:
                return row
    return await repo.first_for_user(user_id)


async def _account_default(
    session: AsyncSession, user_id: str
) -> tuple[UserLlmProvider | None, str, ModelOrigin]:
    """(provider_row, model, origin) for the account default chat selection via profile."""
    selection = await resolve_account_default_model(session, user_id)
    row = None
    if selection.origin == "byok" and selection.provider_id:
        row = await _load_provider(session, user_id, selection.provider_id)
    return row, selection.model, selection.origin


async def user_has_provider(session: AsyncSession, user_id: str) -> bool:
    """Whether the user has at least one configured BYOK provider."""
    from agentcore.db.repositories import UserLlmProviderRepository

    return await UserLlmProviderRepository(session).count_for_user(user_id) > 0


async def list_user_providers(session: AsyncSession, user_id: str) -> list[UserLlmProvider]:
    """All of a user's BYOK provider rows (the catalog reads these to discover models).

    Lives on the resolve bridge (the single llm↔db seam) so the catalog stays a pure
    llm-layer module.
    """
    from agentcore.db.repositories import UserLlmProviderRepository

    return list(await UserLlmProviderRepository(session).list_for_user(user_id))


async def resolve_provider_credentials(
    session: AsyncSession, user_id: str, provider_id: str
) -> LLMCredentials | None:
    """Decrypt a specific provider's credentials (owner-scoped). None if missing/undecryptable."""
    row = await _load_provider(session, user_id, provider_id)
    if row is None:
        return None
    return _decrypt_provider(row, user_id)


async def resolve_user_llm_credentials(
    session: AsyncSession, user_id: str, *, provider_id: str | None = None
) -> LLMCredentials | None:
    """BYOK credentials for a ``provider_id``, or the account's default chat provider.

    Kept as the general「the user's BYOK credentials」entry point: callers that pin a
    provider pass ``provider_id``; callers that just want the account default omit it.
    """
    if provider_id:
        return await resolve_provider_credentials(session, user_id, provider_id)
    row = await _default_chat_provider_row(session, user_id)
    if row is None:
        return None
    return _decrypt_provider(row, user_id)


async def resolve_account_default_model(session: AsyncSession, user_id: str) -> ModelSelection:
    """Account default main slot (default profile / system glm-5.2 preset)."""
    from agentcore.llm.model_profiles import LlmModelProfileService

    expanded = await LlmModelProfileService(session).expand(user_id, None)
    return expanded.main


async def resolve_conversation_model_selection(
    session: AsyncSession,
    conv,
    user_id: str,
) -> ModelSelection:
    """Resolve main model + origin + provider for a user-facing turn (profile expand).

    Conversation ``model_override`` wins when present; else the pinned
    assembly; else account ``default_assembly_id``; else system glm-5.2
    preset. Live expand — dangling provider pins fall back silently.
    """
    from agentcore.llm.model_profiles import LlmModelProfileService

    expanded = await LlmModelProfileService(session).expand_for_conversation(user_id, conv)
    return expanded.main


def _model_config_from_creds(creds: LLMCredentials, model: str, purpose: str) -> ModelConfig:
    return ModelConfig(
        model=model,
        base_url=creds.base_url,
        api_key=creds.api_key,
        source="byok" if creds.source != "platform" else "platform",
        purpose=purpose,
        provider_id=creds.provider_id,
        label=creds.label,
    )


async def resolve_background_user_fallback(
    session: AsyncSession,
    user_id: str,
    purpose: ModelPurpose = "title",
    *,
    conversation_id: str | None = None,
) -> ModelConfig | None:
    """BYOK follow-main after platform chrome is unavailable or auth-rejected.

    Never reads a combination background slot. A conversation id uses that
    conversation's main; otherwise the account star. The model id is the
    already-resolved chat model (after a dormant catalog rewrite, that
    endpoint's seed) — never ``PLATFORM_BACKGROUND_MODEL``. Pair with
    ``resolve_and_gate_background_user_fallback`` (source=user, no platform quota).
    """
    from agentcore.llm.model_profiles import LlmModelProfileService

    expanded = await LlmModelProfileService(session).expand_for_conversation_id(
        user_id, conversation_id
    )
    main = expanded.main
    if main.origin == "byok" and main.provider_id:
        row = await _load_provider(session, user_id, main.provider_id)
        if row is not None:
            creds = _decrypt_provider(row, user_id)
            if creds is not None and main.model.strip():
                return _model_config_from_creds(creds, main.model, purpose)
    row, chat_model, _origin = await _account_default(session, user_id)
    if row is not None:
        creds = _decrypt_provider(row, user_id)
        if creds is not None and chat_model.strip():
            return _model_config_from_creds(creds, chat_model, purpose)
    return None


async def resolve_model_config(
    session: AsyncSession,
    user_id: str,
    purpose: ModelPurpose = "chat",
    *,
    conversation_id: str | None = None,
) -> ModelConfig | None:
    """Thin re-export — strategy lives in :func:`model_selection.select_model_config`."""
    from agentcore.llm.model_selection import select_model_config

    return await select_model_config(
        session, user_id, purpose, conversation_id=conversation_id
    )


async def resolve_credentials(
    session: AsyncSession,
    user_id: str,
    purpose: ProviderPurpose = "user_facing",
) -> LLMCredentials | None:
    """Legacy credential carrier for factory / route preflight."""
    scenario = "chat" if purpose == "user_facing" else "title"
    cfg = await resolve_model_config(session, user_id, scenario)
    if cfg is None:
        return None
    return LLMCredentials(
        api_key=cfg.api_key,
        base_url=cfg.base_url,
        default_model=cfg.model,
        source="platform" if cfg.source == "platform" else "user",
        provider_id=cfg.provider_id,
        label=cfg.label,
    )


def resolve_turn_model(
    credentials: LLMCredentials | None,
    *,
    conversation_model: str | None = None,
) -> str:
    """Thin re-export — strategy lives in :func:`model_selection.select_turn_model`."""
    from agentcore.llm.model_selection import select_turn_model

    return select_turn_model(credentials, conversation_model=conversation_model)


async def resolve_user_chat_model(session: AsyncSession, user_id: str) -> str:
    """Thin re-export — strategy lives in :func:`model_selection.select_user_chat_model`."""
    from agentcore.llm.model_selection import select_user_chat_model

    return await select_user_chat_model(session, user_id)
