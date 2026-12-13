"""User-level billing helpers.

NOTE: the gate is intentionally NOT re-exported here. ``billing.gate`` imports
``db.repositories`` → ``billing.preference``; pulling the gate into this package
``__init__`` would close that chain into a circular import. Import
``preflight_llm_credentials`` from ``agentcore.billing.gate``.
"""

from agentcore.billing.preference import (
    is_platform_available,
    platform_catalog_visible,
)

__all__ = [
    "is_platform_available",
    "platform_catalog_visible",
]
