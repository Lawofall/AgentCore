"""Refresh tokens (stdlib crypto)."""

import hashlib
import secrets


def hash_refresh_token(raw: str) -> str:
    """Hash a refresh token for storage.

    Refresh tokens are high-entropy random strings (not user-chosen secrets),
    so a fast cryptographic digest is sufficient and avoids a slow KDF on the
    hot refresh path. Only the hash is ever persisted.
    """
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def generate_refresh_token() -> tuple[str, str]:
    """Return ``(raw, hash)``: send ``raw`` to the client, persist ``hash``."""
    raw = secrets.token_urlsafe(48)
    return raw, hash_refresh_token(raw)
