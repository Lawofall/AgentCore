"""Integration tests for product notices (``/v1/notices*`` + ``/v1/admin/notices*``)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from agentcore.db.repositories.notices import ProductNoticeRepository
from tests.integration.conftest import login_admin, register_and_login

_PW = "password123"


async def _admin_login(client, make_admin, username: str = "notice-admin"):
    user, password = await make_admin(username, _PW)
    await login_admin(client, user, password)


async def _create_and_publish(
    client,
    *,
    title: str = "维护公告",
    body: str = "今晚维护",
    severity: str = "normal",
    surface: str = "banner",
    dismiss_policy: str = "once",
    cta_label: str | None = None,
    cta_url: str | None = None,
    start_at: str | None = None,
    end_at: str | None = None,
) -> str:
    payload: dict = {
        "title": title,
        "body": body,
        "severity": severity,
        "surface": surface,
        "dismiss_policy": dismiss_policy,
    }
    if cta_label is not None:
        payload["cta_label"] = cta_label
    if cta_url is not None:
        payload["cta_url"] = cta_url
    if start_at is not None:
        payload["start_at"] = start_at
    if end_at is not None:
        payload["end_at"] = end_at
    r = await client.post("/v1/admin/notices", json=payload)
    assert r.status_code == 201, r.text
    notice_id = r.json()["id"]
    r = await client.post(f"/v1/admin/notices/{notice_id}/publish")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "published"
    assert r.json()["published_at"] is not None
    return notice_id


async def test_publish_then_active_visible(client, make_admin):
    await _admin_login(client, make_admin, "notice-pub-admin")
    notice_id = await _create_and_publish(
        client, title="上线公告", body="v1 已发布", severity="high", surface="banner"
    )

    # switch to product user
    await register_and_login(client, "notice-pub-user", password=_PW)

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["banner"] is not None
    assert body["banner"]["id"] == notice_id
    assert body["banner"]["title"] == "上线公告"
    assert body["banner"]["body"] == "v1 已发布"
    assert body["banner"]["dismissed"] is False
    assert "inbox" not in body


async def test_dismiss_once_hides_banner(client, make_admin):
    await _admin_login(client, make_admin, "notice-dismiss-admin")
    notice_id = await _create_and_publish(
        client, dismiss_policy="once", surface="banner", title="可关闭横幅"
    )

    await register_and_login(client, "notice-dismiss-user", password=_PW)

    r = await client.get("/v1/notices/active")
    assert r.json()["banner"]["id"] == notice_id

    r = await client.post(f"/v1/notices/{notice_id}/dismiss")
    assert r.status_code == 204, r.text

    # idempotent
    r = await client.post(f"/v1/notices/{notice_id}/dismiss")
    assert r.status_code == 204, r.text

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    assert r.json()["banner"] is None


async def test_never_cannot_dismiss(client, make_admin):
    await _admin_login(client, make_admin, "notice-never-admin")
    notice_id = await _create_and_publish(
        client, dismiss_policy="never", surface="banner", title="不可关闭"
    )

    await register_and_login(client, "notice-never-user", password=_PW)

    r = await client.post(f"/v1/notices/{notice_id}/dismiss")
    assert r.status_code == 409, r.text

    r = await client.get("/v1/notices/active")
    assert r.json()["banner"]["id"] == notice_id


async def test_outside_time_window_hidden(client, make_admin):
    await _admin_login(client, make_admin, "notice-window-admin")
    past_end = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    future_start = (datetime.now(UTC) + timedelta(days=1)).isoformat()

    expired_id = await _create_and_publish(client, title="已过期", end_at=past_end, surface="banner")
    future_id = await _create_and_publish(
        client, title="未开始", start_at=future_start, surface="banner"
    )

    await register_and_login(client, "notice-window-user", password=_PW)

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    body = r.json()
    ids = set()
    if body["banner"]:
        ids.add(body["banner"]["id"])
    if body["modal"]:
        ids.add(body["modal"]["id"])
    assert expired_id not in ids
    assert future_id not in ids


async def test_non_admin_cannot_access_admin_notices(client):
    await register_and_login(client, "notice-plain-user", password=_PW)

    r = await client.get("/v1/admin/notices")
    assert r.status_code == 403

    r = await client.post(
        "/v1/admin/notices",
        json={"title": "x", "body": "y", "severity": "normal", "surface": "banner"},
    )
    assert r.status_code == 403


async def test_modal_active_and_dismiss(client, make_admin):
    """surface=modal → active.modal; dismiss clears modal."""
    await _admin_login(client, make_admin, "notice-modal-admin")
    notice_id = await _create_and_publish(
        client,
        title="政策弹窗",
        body="额度调整说明",
        severity="normal",
        surface="modal",
        dismiss_policy="once",
    )

    await register_and_login(client, "notice-modal-user", password=_PW)

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["modal"] is not None
    assert body["modal"]["id"] == notice_id
    assert body["modal"]["dismissed"] is False
    # No competing banner in this fixture.
    assert body["banner"] is None

    r = await client.post(f"/v1/notices/{notice_id}/dismiss")
    assert r.status_code == 204, r.text

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["modal"] is None


async def test_modal_suppresses_non_critical_banner(client, make_admin):
    """Undismissed modal suppresses non-critical banner."""
    await _admin_login(client, make_admin, "notice-modal-suppress-admin")
    modal_id = await _create_and_publish(
        client, title="弹窗", body="m", surface="modal", severity="normal"
    )
    await _create_and_publish(client, title="高优横幅", body="b", surface="banner", severity="high")

    await register_and_login(client, "notice-modal-suppress-user", password=_PW)

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["modal"]["id"] == modal_id
    assert body["banner"] is None


async def test_modal_banner_priority(client, make_admin):
    """critical banner coexists with modal; normal/high banner is suppressed."""
    await _admin_login(client, make_admin, "notice-prio-admin")
    modal_id = await _create_and_publish(
        client, title="弹窗", body="m", surface="modal", severity="normal"
    )
    await _create_and_publish(client, title="高优横幅", body="h", surface="banner", severity="high")
    critical_id = await _create_and_publish(
        client, title="紧急横幅", body="c", surface="banner", severity="critical"
    )

    await register_and_login(client, "notice-prio-user", password=_PW)

    r = await client.get("/v1/notices/active")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["modal"]["id"] == modal_id
    # critical wins over modal suppression
    assert body["banner"] is not None
    assert body["banner"]["id"] == critical_id
    assert body["banner"]["severity"] == "critical"


async def test_modal_never_rejected_on_create_and_update(client, make_admin):
    await _admin_login(client, make_admin, "notice-modal-never-admin")

    r = await client.post(
        "/v1/admin/notices",
        json={
            "title": "坏弹窗",
            "body": "x",
            "severity": "normal",
            "surface": "modal",
            "dismiss_policy": "never",
        },
    )
    assert r.status_code == 400, r.text

    # Create a valid modal, then patch dismiss_policy → never
    r = await client.post(
        "/v1/admin/notices",
        json={
            "title": "好弹窗",
            "body": "y",
            "severity": "normal",
            "surface": "modal",
            "dismiss_policy": "once",
        },
    )
    assert r.status_code == 201, r.text
    notice_id = r.json()["id"]

    r = await client.patch(
        f"/v1/admin/notices/{notice_id}",
        json={"dismiss_policy": "never"},
    )
    assert r.status_code == 400, r.text

    # Create banner+never, then patch surface → modal
    r = await client.post(
        "/v1/admin/notices",
        json={
            "title": "永不关横幅",
            "body": "z",
            "severity": "normal",
            "surface": "banner",
            "dismiss_policy": "never",
        },
    )
    assert r.status_code == 201, r.text
    banner_id = r.json()["id"]
    r = await client.patch(
        f"/v1/admin/notices/{banner_id}",
        json={"surface": "modal"},
    )
    assert r.status_code == 400, r.text


async def test_modal_never_rejected_for_non_route_writers(session_factory):
    """Ops publishes straight through the repository (publish-product-notice.mjs runs
    inside the api container), so the invariant must hold with no admin route in the loop."""
    async with session_factory() as session:
        repo = ProductNoticeRepository(session)
        with pytest.raises(ValueError):
            await repo.create(
                title="绕过路由的坏弹窗",
                body="x",
                severity="high",
                surface="modal",
                dismiss_policy="never",
                created_by=str(uuid4()),
            )


async def test_removed_inbox_surfaces_rejected(client, make_admin):
    await _admin_login(client, make_admin, "notice-removed-surface-admin")
    for surface in ("inbox", "both"):
        r = await client.post(
            "/v1/admin/notices",
            json={
                "title": "旧展示面",
                "body": "x",
                "severity": "normal",
                "surface": surface,
            },
        )
        assert r.status_code == 422, r.text
