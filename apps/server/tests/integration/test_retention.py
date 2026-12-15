"""Integration test for the retention sweep (决策⑦), backed by real PostgreSQL.

Auto-skips when no PostgreSQL is reachable (via ``session_factory``). The sweep
uses ``async_session_factory`` directly (not the request-scoped ``get_db``), so it
is repointed at the test schema here; ``data_dir`` + storage are redirected to a
tmp dir so the purge only touches throwaway files.

项目即工作区: aged soft-deleted projects purge shared ``folder:<id>`` space;
aged soft-deleted 裸聊 purge ``conv:<id>``; project-member conversation rows do
not rmtree the shared project root.
"""

from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import select, update

from agentcore.config import settings
from agentcore.db.models import Agent, Folder
from agentcore.db.repositories import (
    AgentRepository,
    FolderRepository,
    UserRepository,
)
from agentcore.storage.factory import build_storage_provider
from agentcore.workspace import retention as retention_mod
from agentcore.workspace.locate import resolve_workspace_root, workspace_root_path
from agentcore.workspace.snapshots import create_snapshot


def _seed_space(uid: str, folder_rel_path: str | None, conv_id: str) -> None:
    root = resolve_workspace_root(
        user_id=uid, folder_rel_path=folder_rel_path, conversation_id=conv_id
    )
    (root / "file.txt").write_text("data", encoding="utf-8")


async def test_retention_sweep_purges_aged_soft_deletes(
    session_factory, tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(retention_mod, "async_session_factory", session_factory)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    monkeypatch.setattr(settings, "storage_backend", "filesystem")
    monkeypatch.setattr(settings, "workspace_retention_days", 30)
    build_storage_provider.cache_clear()

    aged = datetime.now() - timedelta(days=40)

    async with session_factory() as s:
        uid = (await UserRepository(s).create(username="ret", display_name="ret")).user_id

    async with session_factory() as s:
        folder_a = await FolderRepository(s).create(user_id=uid, name="A")
        folder_b = await FolderRepository(s).create(user_id=uid, name="B")
    fa, fb = folder_a.id, folder_b.id

    async with session_factory() as s:
        repo = AgentRepository(s)
        # Born into project B (shared folder space).
        grouped = await repo.create(user_id=uid, name="grouped", folder_id=fb)
        grouped_alive = await repo.create(user_id=uid, name="grouped-alive", folder_id=fb)
        ungrouped = await repo.create(user_id=uid, name="ungrouped")
        recent = await repo.create(user_id=uid, name="recent")
    gid, gaid, ugid, rid = grouped.id, grouped_alive.id, ungrouped.id, recent.id

    _seed_space(uid, folder_b.rel_path, gid)  # shared project root
    _seed_space(uid, None, ugid)
    await create_snapshot(
        user_id=uid, folder_id=fb, folder_rel_path=folder_b.rel_path, conversation_id=gid
    )
    await create_snapshot(
        user_id=uid, folder_id=None, folder_rel_path=None, conversation_id=ugid
    )

    async with session_factory() as s:
        await FolderRepository(s).soft_delete(fa, user_id=uid)
        cr = AgentRepository(s)
        await cr.soft_delete(gid, user_id=uid)
        await cr.soft_delete(ugid, user_id=uid)
        await cr.soft_delete(rid, user_id=uid)

    async with session_factory() as s:
        await s.execute(update(Folder).where(Folder.id == fa).values(deleted_at=aged))
        await s.execute(
            update(Agent).where(Agent.id.in_([gid, ugid])).values(deleted_at=aged)
        )
        await s.commit()

    result = await retention_mod.run_retention_sweep()

    assert result["folders"] == 1
    assert result["conversations"] == 2

    async with session_factory() as s:
        folders = (await s.execute(select(Folder.id))).scalars().all()
        convs = (await s.execute(select(Agent.id))).scalars().all()

    assert fa not in folders
    assert fb in folders
    assert gid not in convs and ugid not in convs
    assert rid in convs and gaid in convs

    # Soft-deleted project member did NOT rmtree the shared project space (sibling alive).
    assert workspace_root_path(
        user_id=uid, folder_rel_path=folder_b.rel_path, conversation_id=gaid
    ).exists()
    assert not workspace_root_path(
        user_id=uid, folder_rel_path=None, conversation_id=ugid
    ).exists()

    build_storage_provider.cache_clear()


async def test_purge_does_not_rmtree_the_name_a_new_folder_took_over(
    session_factory, tmp_path: Path, monkeypatch
):
    """删掉「资料」再新建同名「资料」，30 天后清理旧行不能删掉新目录。

    Soft-delete releases the visible slot immediately (the directory goes to the
    tombstone area), so the purged row's stored ``rel_path`` may belong to someone
    else by the time retention runs. The sweep must go by id, never by that slot.
    """
    monkeypatch.setattr(retention_mod, "async_session_factory", session_factory)
    monkeypatch.setattr(settings, "data_dir", str(tmp_path))
    monkeypatch.setattr(settings, "storage_backend", "filesystem")
    monkeypatch.setattr(settings, "workspace_retention_days", 30)
    build_storage_provider.cache_clear()

    async with session_factory() as s:
        uid = (await UserRepository(s).create(username="retslot", display_name="r")).user_id

    async with session_factory() as s:
        old = await FolderRepository(s).create(user_id=uid, name="资料")
    old_id, slot = old.id, old.rel_path

    async with session_factory() as s:
        await FolderRepository(s).soft_delete(old_id, user_id=uid)

    async with session_factory() as s:
        fresh = await FolderRepository(s).create(user_id=uid, name="资料")
    # Same slot, different folder — that is the point of releasing the name.
    assert fresh.rel_path == slot
    _seed_space(uid, fresh.rel_path, "")

    async with session_factory() as s:
        await s.execute(
            update(Folder)
            .where(Folder.id == old_id)
            .values(deleted_at=datetime.now() - timedelta(days=40))
        )
        await s.commit()

    assert (await retention_mod.run_retention_sweep())["folders"] == 1

    assert (
        workspace_root_path(user_id=uid, folder_rel_path=slot, conversation_id="")
        / "file.txt"
    ).read_text(encoding="utf-8") == "data"

    build_storage_provider.cache_clear()
