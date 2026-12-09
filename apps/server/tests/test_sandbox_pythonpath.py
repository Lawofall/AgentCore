"""D11' PYTHONPATH: code_execute auto rels + card pythonpath share one resolve/merge.

产品侧 `agentcore.tools.sandbox.pythonpath` 的单元保障。原先住在
`test_pythonpath_code_execute.py`（与评测引擎同文件），引擎移除后迁出，
故本文件只依赖产品模块，不引用评测引擎。
"""

from __future__ import annotations

import os
from pathlib import Path

from agentcore.tools.sandbox.pythonpath import (
    default_pythonpath_rels,
    merge_pythonpath_into_env,
    resolve_pythonpath_abs,
)


def test_default_pythonpath_rels_detects_src_and_lib(tmp_path: Path):
    (tmp_path / "src").mkdir()
    (tmp_path / "lib").mkdir()
    assert default_pythonpath_rels(tmp_path) == [".", "src", "lib"]


def test_default_pythonpath_rels_root_only(tmp_path: Path):
    assert default_pythonpath_rels(tmp_path) == ["."]


def test_resolve_and_merge_match_card_pythonpath(tmp_path: Path):
    (tmp_path / "src").mkdir()
    abs_src = str((tmp_path / "src").resolve())
    assert resolve_pythonpath_abs(tmp_path, ["src"]) == [abs_src]
    env = merge_pythonpath_into_env(
        tmp_path, {"PYTHONPATH": "keep-me"}, rels=["src"]
    )
    assert env["PYTHONPATH"].split(os.pathsep)[0] == abs_src
    assert env["PYTHONPATH"].endswith("keep-me")


def test_auto_merge_includes_src_like_product(tmp_path: Path):
    (tmp_path / "src").mkdir()
    env = merge_pythonpath_into_env(tmp_path, {})
    parts = env["PYTHONPATH"].split(os.pathsep)
    assert str(tmp_path.resolve()) in parts
    assert str((tmp_path / "src").resolve()) in parts
