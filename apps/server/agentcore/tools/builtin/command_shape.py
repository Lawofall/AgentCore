"""What a human command *means* — classified once, at the entrance.

The model types one command; ``run`` decides which kernel runs it. That decision
used to be made twice: ``run`` asked "is this a verify command" with a predicate,
then ``execute_verify`` asked the same predicate again before executing. The
second answer was necessarily true — the caller had already proven it — so it was
a check that could only fail if the two copies drifted apart.

Here the answer is computed once and carried into the kernel. The allow surface
lives here too, so "what counts as a check" has exactly one home.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal

from agentcore.tools.builtin.long_running import long_running_command_match
from agentcore.tools.builtin.package_install import (
    command_payload_argvs,
    install_prefix_allowed,
    is_install_shaped_argv,
    is_safe_relpath,
    validate_install_argv,
)
from agentcore.tools.builtin.shell_launcher import argv_to_shell

Shape = Literal["process", "background", "verify", "short"]

PROCESS_ACTIONS = frozenset({"read", "stop", "list"})

# Heavy outer-loop shape (typecheck / build) — lengthens command= budget only.
_HEAVY_VERIFY_RE = re.compile(
    r"\b(?:"
    r"tsc\b|vue-tsc\b|typecheck\b|type-check\b|"
    r"(?:npm|pnpm|yarn)\s+run\s+(?:typecheck|type-check|build)\b|"
    r"(?:npm|pnpm|yarn)\s+(?:typecheck|build)\b|"
    r"cargo\s+(?:check|build)\b|go\s+build\b"
    r")",
    re.IGNORECASE,
)

ALLOWED_PREFIXES: tuple[tuple[str, ...], ...] = (
    # package install / ci (bounded; registry pinned via package_install env)
    ("npm", "install"),
    ("npm", "ci"),
    ("npm", "i"),
    ("pnpm", "install"),
    ("pnpm", "ci"),
    ("pnpm", "i"),
    ("pnpm", "add"),
    ("yarn", "install"),
    ("yarn", "ci"),
    # npm/pnpm/yarn with safe --prefix/--dir/--cwd before *install* verb
    # (test / run test after --prefix is handled in ``allowed_command``).
    ("npm", "--prefix"),
    ("pnpm", "--dir"),
    ("pnpm", "-C"),
    ("yarn", "--cwd"),
    # Python package install (uv / pip / poetry)
    ("pip", "install"),
    ("python", "-m", "pip", "install"),
    ("python3", "-m", "pip", "install"),
    ("uv", "sync"),
    ("uv", "add"),
    ("uv", "pip", "install"),
    ("uv", "--directory"),
    ("poetry", "install"),
    ("poetry", "add"),
    ("poetry", "--directory"),
    # tests
    ("pytest",),
    ("python", "-m", "pytest"),
    ("npx", "vitest"),
    ("npx", "jest"),
    ("pnpm", "test"),
    ("npm", "test"),
    ("yarn", "test"),
    ("uv", "run", "pytest"),
    ("vitest",),
    ("jest",),
    # typecheck / build
    ("tsc",),
    ("npx", "tsc"),
    ("vue-tsc",),
    ("npx", "vue-tsc"),
    ("npm", "run", "typecheck"),
    ("npm", "run", "type-check"),
    ("npm", "run", "build"),
    ("npm", "run", "lint"),
    ("pnpm", "run", "typecheck"),
    ("pnpm", "run", "type-check"),
    ("pnpm", "run", "build"),
    ("pnpm", "run", "lint"),
    ("pnpm", "typecheck"),
    ("pnpm", "build"),
    ("yarn", "typecheck"),
    ("yarn", "build"),
    ("yarn", "run", "typecheck"),
    ("yarn", "run", "build"),
    ("cargo", "test"),
    ("cargo", "check"),
    ("cargo", "build"),
    ("go", "test"),
    ("go", "build"),
    ("python", "-m", "mypy"),
    ("mypy",),
    ("uv", "run", "mypy"),
)

# Mirrors completion._VERIFY_COMMAND_RE — keep allow surface honest for explicit command=.
_VERIFY_SHAPED_RE = re.compile(
    r"\b(?:"
    r"tsc\b|vue-tsc\b|typecheck\b|"
    r"(?:npm|pnpm|yarn)\s+(?:ci|install|i|add)\b|"
    r"(?:pip3?|poetry)\s+(?:install|add)\b|"
    r"uv\s+(?:sync|add)\b|"
    r"uv\s+pip\s+install\b|"
    r"(?:python3?|py)\s+-m\s+pip\s+install\b|"
    r"(?:npm|pnpm|yarn)\s+run\s+(?:test|typecheck|type-check|build|lint)\b|"
    r"(?:npm|pnpm|yarn)\s+test\b|"
    r"pytest\b|vitest\b|\bjest\b|mypy\b|"
    r"cargo\s+(?:test|check|build)\b|go\s+(?:test|build)\b|"
    r"(?:mvn|gradlew?)\s+test\b"
    r")",
    re.IGNORECASE,
)


def is_node_test_argv(argv: list[str]) -> bool:
    """Allow ``node --test`` plus optional workspace-relative test paths."""
    if len(argv) < 2 or argv[0].lower() != "node" or argv[1] != "--test":
        return False
    for token in argv[2:]:
        if token == "--":
            continue
        # Block ``-e`` / ``--eval`` / ``--require`` and other node flags.
        if token.startswith("-") or not is_safe_relpath(token):
            return False
    return True


def is_npm_prefix_test_argv(argv: list[str]) -> bool:
    """Allow ``npm --prefix <workspace-rel> test`` and ``… run test`` only.

    Does not open arbitrary ``npm run <script>``. Install verbs stay on
    ``validate_install_argv`` (this helper never treats ``test`` as install).
    """
    if not argv or argv[0].lower() != "npm":
        return False
    i = 1
    saw_prefix = False
    while i < len(argv):
        tok = argv[i]
        low = tok.lower()
        if low == "--prefix" and i + 1 < len(argv):
            if not is_safe_relpath(argv[i + 1]):
                return False
            saw_prefix = True
            i += 2
            continue
        if low.startswith("--prefix="):
            _, _, val = tok.partition("=")
            if not is_safe_relpath(val):
                return False
            saw_prefix = True
            i += 1
            continue
        break
    if not saw_prefix or i >= len(argv):
        return False
    verb = argv[i].lower()
    if verb == "test":
        return True
    return verb == "run" and i + 1 < len(argv) and argv[i + 1].lower() == "test"


_PNPM_FILTER_VERBS = frozenset({"test", "typecheck", "type-check", "build", "lint"})


def is_pnpm_filter_verify_argv(argv: list[str]) -> bool:
    """Allow ``pnpm --filter <name> test|typecheck|build|lint`` (and ``run``)."""
    if not argv or argv[0].lower() != "pnpm":
        return False
    i = 1
    saw_filter = False
    while i < len(argv):
        tok = argv[i]
        low = tok.lower()
        if low in ("--filter", "-f") and i + 1 < len(argv):
            name = argv[i + 1]
            if not name or any(ch in name for ch in ";&|`$"):
                return False
            saw_filter = True
            i += 2
            continue
        if low.startswith("--filter="):
            _, _, name = tok.partition("=")
            if not name or any(ch in name for ch in ";&|`$"):
                return False
            saw_filter = True
            i += 1
            continue
        break
    if not saw_filter or i >= len(argv):
        return False
    verb = argv[i].lower()
    if verb in _PNPM_FILTER_VERBS:
        return True
    return verb == "run" and i + 1 < len(argv) and argv[i + 1].lower() in _PNPM_FILTER_VERBS


def command_looks_like_test(argv: list[str]) -> bool:
    if is_install_shaped_argv(argv):
        return False
    joined = " ".join(argv).lower()
    return bool(
        re.search(r"\b(?:test|pytest|vitest|jest)\b", joined)
        and not re.search(r"\b(?:typecheck|type-check|tsc)\b", joined)
    )


def allowed_command(argv: list[str]) -> bool:
    if not argv:
        return False
    # Install with ``--prefix`` / ``--dir`` / ``--cwd`` before the verb: prefix table
    # alone is insufficient (variable path token); validate via package_install.
    if install_prefix_allowed(argv):
        return validate_install_argv(argv) is None
    # ``node --test`` is not a prefix-table shape; ``npm --prefix … test`` must
    # not be forced through the install-only dir-flag channel.
    if (
        is_node_test_argv(argv)
        or is_npm_prefix_test_argv(argv)
        or is_pnpm_filter_verify_argv(argv)
    ):
        return True
    for prefix in ALLOWED_PREFIXES:
        if len(argv) >= len(prefix) and tuple(argv[: len(prefix)]) == prefix:
            # Bare ``npm --prefix`` without a following install verb is not enough.
            dir_prefixes = (
                ("npm", "--prefix"),
                ("pnpm", "--dir"),
                ("pnpm", "-C"),
                ("yarn", "--cwd"),
                ("uv", "--directory"),
                ("poetry", "--directory"),
            )
            if prefix in dir_prefixes:
                return install_prefix_allowed(argv) and validate_install_argv(argv) is None
            return True
    return False


def allowed_verify_argv(argv: list[str]) -> bool:
    if allowed_command(argv):
        return True
    if is_install_shaped_argv(argv):
        return validate_install_argv(argv) is None
    return bool(_VERIFY_SHAPED_RE.search(argv_to_shell(argv)))


def heavy_verify_argv(argv: list[str]) -> bool:
    """True when argv looks like typecheck/build (verify_policy=inner gate)."""
    return bool(_HEAVY_VERIFY_RE.search(argv_to_shell(argv)))


@dataclass(frozen=True)
class CommandShape:
    """The entrance verdict: which kernel, plus the segments it was read from."""

    shape: Shape
    payloads: tuple[tuple[str, ...], ...] = ()


def classify_command_shape(arguments: dict[str, Any]) -> CommandShape:
    """One answer for "what is this". Nothing downstream asks again."""
    action = str(arguments.get("action") or "").strip().lower()
    if action in PROCESS_ACTIONS:
        return CommandShape("process")

    command = str(arguments.get("command") or "").strip()
    if arguments.get("background") is True:
        return CommandShape("background")

    payloads: tuple[tuple[str, ...], ...] = tuple(
        tuple(argv) for argv in command_payload_argvs(command)
    )
    if command and long_running_command_match(command):
        return CommandShape("background", payloads)
    if not payloads:
        return CommandShape("short")
    if any(
        is_install_shaped_argv(list(argv)) or allowed_verify_argv(list(argv))
        for argv in payloads
    ):
        return CommandShape("verify", payloads)
    return CommandShape("short", payloads)
