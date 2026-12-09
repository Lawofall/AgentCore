"""product_help corpus integrity & cross-surface settings-name fork gate.

The in-app interactive manual (``#/toolbox/manual``) has been removed;
``product_help_corpus.json`` is now a standalone backend fact source.
This test guards:
1. ``product_help`` body and corpus never emit dead ``#/toolbox/manual`` links.
2. Corpus sections & aliases are internally consistent and non-empty.
3. Desktop settings page names fork with mobile (☰ → 设置 → …) and only name
   real narrow-visible MorePage rows.
"""

from __future__ import annotations

import re
from pathlib import Path

from agentcore.runtime.skills import build_system_skill_registry
from agentcore.runtime.skills.product_help import (
    format_product_help_section,
    load_product_help_corpus,
)

_REPO_ROOT = Path(__file__).resolve().parents[3]
_PRODUCT_HELP_SKILL_NAMES = ("product_help",)


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def _skill_bodies(names: tuple[str, ...]) -> str:
    reg = build_system_skill_registry()
    parts: list[str] = []
    for name in names:
        skill = reg.get(name)
        _require(skill is not None, f"{name} skill missing from system registry")
        assert skill is not None
        parts.append(skill.body)
    return "\n".join(parts)


def test_product_help_has_no_retired_in_app_manual_links():
    how = _skill_bodies(_PRODUCT_HELP_SKILL_NAMES)
    assert "#/toolbox/manual" not in how
    assert "/toolbox/manual" not in how

    corpus = load_product_help_corpus()
    sections = corpus["sections"]
    assert sections, "product_help_corpus.json must not be empty"
    section_ids = {str(s["id"]) for s in sections}

    for sec in sections:
        assert "href" not in sec or not sec["href"], (
            f"section {sec['id']!r} still carries retired manual href: {sec.get('href')!r}"
        )
        rendered = format_product_help_section(sec)
        assert "#/toolbox/manual" not in rendered
        assert "/toolbox/manual" not in rendered

    for alias, target in (corpus.get("aliases") or {}).items():
        assert target in section_ids, (
            f"alias {alias!r} points to unknown section {target!r}"
        )


# Desktop product copy uses「设置 · {侧栏}」；narrow hub is ☰ → MorePage「设置」行。
# Cheap fork gate: each desktop page name must share a sentence with 手机,
# and every「再点「X」」must be a real narrow-visible MorePage label.
_SURFACE_FORK_SKILL_NAMES = _PRODUCT_HELP_SKILL_NAMES
_DESKTOP_SETTINGS_PAGES = ("设置 · 服务商", "设置 · 用量")
_DESKTOP_MORE_PAGE = (
    _REPO_ROOT / "apps" / "desktop" / "src" / "renderer" / "pages" / "MorePage.tsx"
)
_NARROW_PRODUCT = (
    _REPO_ROOT / "apps" / "desktop" / "src" / "renderer" / "lib" / "narrowProduct.ts"
)
_NAV_ITEM = re.compile(
    r'label:\s*"(?P<label>[^"]+)",\s*path:\s*"(?P<path>/more[^"]*)"'
)
_HIDDEN_SETTINGS_PATH = re.compile(r'"(/more/[^"]+)"')
_MOBILE_TAP_PAGE = re.compile(r"再点「(?P<label>[^」]+)」")


def _sentence_units(body: str) -> list[str]:
    units: list[str] = []
    for para in re.split(r"\n- ", body):
        units.extend(u.strip() for u in para.split("。") if u.strip())
    return units


def _narrow_hidden_settings_paths(src: str) -> frozenset[str]:
    block = re.search(
        r"NARROW_HIDDEN_SETTINGS_PATHS = new Set\(\[([^\]]+)\]\)",
        src,
    )
    _require(
        block is not None,
        f"parse failure: NARROW_HIDDEN_SETTINGS_PATHS not found in {_NARROW_PRODUCT.name}",
    )
    assert block is not None
    return frozenset(_HIDDEN_SETTINGS_PATH.findall(block.group(1)))


def test_product_help_settings_page_names_fork_by_surface():
    """Wide settings names must fork; ☰「再点」must be visible MorePage rows."""
    more_src = _DESKTOP_MORE_PAGE.read_text(encoding="utf-8")
    hidden = _narrow_hidden_settings_paths(_NARROW_PRODUCT.read_text(encoding="utf-8"))
    items = [
        (m.group("label"), m.group("path")) for m in _NAV_ITEM.finditer(more_src)
    ]
    _require(items, f"expected NAV_GROUPS items in {_DESKTOP_MORE_PAGE.name}")
    all_labels = frozenset(label for label, _ in items)
    narrow_labels = frozenset(
        label for label, path in items if path not in hidden
    )
    more_routes = frozenset(path for _, path in items)

    _require("能力" in all_labels, f"expected 能力 row in {_DESKTOP_MORE_PAGE.name}")
    _require("服务商" in all_labels, f"expected 服务商 row in {_DESKTOP_MORE_PAGE.name}")
    _require("用量" in all_labels, f"expected 用量 row in {_DESKTOP_MORE_PAGE.name}")
    _require("/more/model" in more_routes, "desktop /more/model route missing")
    _require("/more/providers" in more_routes, "desktop /more/providers route missing")
    _require("/more/usage" in more_routes, "desktop /more/usage route missing")
    _require("能力" in narrow_labels, "narrow must keep 能力")
    _require("服务商" in narrow_labels, "narrow must keep 服务商")
    _require("反馈" not in narrow_labels, "narrow hides 反馈")

    body = _skill_bodies(_SURFACE_FORK_SKILL_NAMES)
    _require("☰" in body, "narrow settings path must name ☰ (no 底栏 tab)")
    units = _sentence_units(body)
    for name in _DESKTOP_SETTINGS_PAGES:
        hits = [u for u in units if name in u]
        _require(hits, f"{name!r} disappeared from product_help* (desktop name must stay)")
        unforked = [u for u in hits if "手机" not in u]
        assert not unforked, (
            f"{name!r} appears without a 手机 fork in the same sentence:\n- "
            + "\n- ".join(unforked)
        )

    claimed = [n.strip() for n in _MOBILE_TAP_PAGE.findall(body)]
    _require(claimed, "expected at least one ☰「再点「…」」narrow path in product_help*")
    invented = [n for n in claimed if n not in narrow_labels]
    assert not invented, (
        "product_help* invented narrow page names not in visible MorePage labels: "
        + ", ".join(invented)
        + f" (have {sorted(narrow_labels)})"
    )
