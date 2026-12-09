"""Unit tests for the finish_guard delivery-verification light layer (交付前核验·轻层).

Mirrors the check_contract / out_of_range_markers test posture: finish_guard is a
pure function over content returning concrete rework items, and format_guard_steer
renders them into one injected ``[系统提示]``. Chat finish_guard no longer
flags unclosed fences; CEO delivery honesty is shadow-only — not ``#rN`` /
``[n]`` / bibliography.
"""

from agentcore.runtime.verify import finish_guard, format_guard_steer


def test_in_range_citations_pass():
    assert finish_guard("结论见 [1] 与 [2]。", citation_count=2) == []


def test_no_marker_content_passes():
    assert finish_guard("一段没有任何角标的正文。", citation_count=0) == []


def test_out_of_range_marker_does_not_rework_chat():
    """对话气泡不因悬空 [n] 回炉。"""
    assert finish_guard("依据 [3] 可知……", citation_count=2) == []
    assert finish_guard("据来源 [1] 表明……", citation_count=0) == []
    assert finish_guard("见 [25] 和 [27]。", citation_count=24) == []


def test_code_fence_markers_ignored():
    content = "正文 [1]。\n```python\nfoo = arr[9]\n```\n"
    assert finish_guard(content, citation_count=1) == []


def test_empty_content_passes():
    assert finish_guard("", citation_count=0) == []
    assert finish_guard("   ", citation_count=0) == []


def test_closed_nonempty_fence_passes():
    content = "见下例：\n```python\nprint('hi')\n```\n收工。"
    assert finish_guard(content, citation_count=0) == []


def test_unclosed_fence_does_not_rework():
    """未闭合围栏回炉已撤：不注入 [系统提示]、不清气泡。"""
    assert finish_guard("步骤如下：\n```python\nprint(1)", citation_count=0) == []


def test_empty_fence_with_language_does_not_rework():
    """空语言围栏已撤：```python 空体不再清气泡。"""
    assert finish_guard("示例：\n```python\n```\n", citation_count=0) == []


def test_bare_empty_fence_not_flagged():
    assert finish_guard("```\n```\n", citation_count=0) == []


def test_indented_empty_fence_does_not_rework():
    assert finish_guard("- 代码：\n  ```json\n  ```\n", citation_count=0) == []


def test_stray_citation_does_not_combine_with_structure():
    """悬空 [n] 不进 chat 回炉；空代码块也不再回炉。"""
    content = "见 [5]。\n```python\n```\n"
    assert finish_guard(content, citation_count=2) == []


def test_format_steer_renders_problems():
    steer = format_guard_steer(["问题甲", "问题乙"])
    assert steer.startswith("[系统提示]")
    assert "问题甲" in steer
    assert "问题乙" in steer
    assert "核验未通过" not in steer
    assert "引用核验" not in steer


def test_format_steer_empty_when_clean():
    assert format_guard_steer([]) == ""


def test_format_steer_is_fact_only():
    steer = format_guard_steer(["问题甲"])
    assert "自动核验" not in steer
    assert "道谢" not in steer
    assert "问题甲" in steer


def test_guard_to_steer_roundtrip():
    # 未闭合围栏不再命中；干净正文 → 空串。
    assert (
        format_guard_steer(
            finish_guard("步骤如下：\n```python\nprint(1)", citation_count=0)
        )
        == ""
    )
    assert format_guard_steer(finish_guard("好引用 [1]", citation_count=1)) == ""


def test_chat_finish_guard_allows_search_only_and_forged_rn():
    """search-only / 伪造 #rN 不进对话气泡回炉。"""
    assert finish_guard("见 #r1。", check_citations=False) == []
    assert finish_guard("见 #r9。", check_citations=False) == []
    assert finish_guard("无标记正文", check_citations=False) == []
    assert finish_guard("李四. 某某研究[J]. #r1", check_citations=False) == []


def test_no_delivery_verdict_skips_overview_length_gate():
    # Prose / research turns with no delivery card — long answers OK.
    long = "调研结论。" * 400
    assert (
        finish_guard(
            long,
            citation_count=0,
            delivery_verdict=None,
            overview_max_chars=1000,
        )
        == []
    )


