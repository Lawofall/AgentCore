"""Tests for motion_card journal selection used by research_first."""

from __future__ import annotations


def _sample_card(**overrides):
    base = {
        "motion": "一审判决是否过重",
        "sides": [
            {"key": "pro", "name": "正方", "stance": "过重"},
            {"key": "con", "name": "反方", "stance": "适当"},
        ],
        "fact_pointers": ["#r1"],
        "rationale": "价值判断分歧",
        "form": "debate",
    }
    base.update(overrides)
    return base








def test_message_detail_projects_origin_from_usage():
    """usage.origin（如 execution_harvest）投影到 MessageDetail.origin。"""
    from datetime import datetime

    from agentcore.api.schemas.messages import MessageDetail

    detail = MessageDetail(
        id="m1",
        conversation_id="c1",
        role="user",
        content="【系统收口】后台团队任务已全部完成。",
        created_at=datetime(2026, 1, 1),
        origin="execution_harvest",
    )
    assert detail.origin == "execution_harvest"

