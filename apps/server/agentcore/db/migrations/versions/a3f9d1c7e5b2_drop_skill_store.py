"""drop capability store tables

能力商店整套卸掉：上架 / 版本 / 安装记录 / 举报。货架没有官方供给，只靠用户
上架；删掉上架能力后市场恒为空，故连货架一起收。已安装的技能在用户账号里是
普通文档副本（install 时复制），不在这些表里，删表不影响用户手上的技能。

Revision ID: a3f9d1c7e5b2
Revises: c4f1a8e2b7d9
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a3f9d1c7e5b2"
down_revision: str | None = "c4f1a8e2b7d9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_GROUPS = "shelf_group in ('legal', 'writing', 'research', 'product', 'engineering', 'decision')"


def upgrade() -> None:
    # listings 与 versions 互为外键（listings.current_version_id → versions；
    # versions.listing_id → listings），互相构成依赖环，任何单表先删都会被
    # Postgres 以 DependentObjectsStillExist 拒绝。故先显式拆掉 listings 指向
    # versions 的那条边，剩下的依赖是单向的：reports / installs → listings、versions。
    op.drop_constraint(
        "fk_skill_store_listings_current_version_id",
        "skill_store_listings",
        type_="foreignkey",
        if_exists=True,
    )
    op.drop_table("skill_store_reports")
    op.drop_table("skill_store_installs")
    op.drop_table("skill_store_versions")
    op.drop_table("skill_store_listings")


def downgrade() -> None:
    op.create_table(
        "skill_store_listings",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("author_user_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("source_document_id", postgresql.UUID(as_uuid=False), nullable=True),
        sa.Column("current_version_id", postgresql.UUID(as_uuid=False), nullable=True),
        sa.Column("shelf_group", sa.String(length=32), nullable=False),
        sa.Column(
            "status",
            sa.String(length=32),
            nullable=False,
            server_default=sa.text("'published'"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status in ('published', 'unpublished', 'taken_down')",
            name="ck_skill_store_listings_status",
        ),
        sa.CheckConstraint(_GROUPS, name="ck_skill_store_listings_shelf_group"),
        sa.UniqueConstraint(
            "source_document_id", name="uq_skill_store_listings_source_document"
        ),
    )
    op.create_index("ix_skill_store_listings_author", "skill_store_listings", ["author_user_id"])
    op.create_index(
        "ix_skill_store_listings_status_created",
        "skill_store_listings",
        ["status", "created_at"],
    )
    op.create_index(
        "ix_skill_store_listings_status_group",
        "skill_store_listings",
        ["status", "shelf_group"],
    )

    op.create_table(
        "skill_store_versions",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("listing_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("version_n", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=500), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column("content", sa.Text(), nullable=False, server_default=sa.text("''")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("listing_id", "version_n", name="uq_skill_store_versions_listing_n"),
    )
    op.create_index("ix_skill_store_versions_listing", "skill_store_versions", ["listing_id"])

    op.create_table(
        "skill_store_installs",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("listing_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("version_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("document_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("user_id", "listing_id", name="uq_skill_store_installs_user_listing"),
    )
    op.create_index("ix_skill_store_installs_user", "skill_store_installs", ["user_id"])
    op.create_index("ix_skill_store_installs_listing", "skill_store_installs", ["listing_id"])
    op.create_index("ix_skill_store_installs_document", "skill_store_installs", ["document_id"])
    op.create_index(
        "ix_skill_store_installs_version_id",
        "skill_store_installs",
        ["version_id"],
    )

    op.create_table(
        "skill_store_reports",
        sa.Column("id", postgresql.UUID(as_uuid=False), primary_key=True),
        sa.Column("user_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("listing_id", postgresql.UUID(as_uuid=False), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint("user_id", "listing_id", name="uq_skill_store_reports_user_listing"),
    )
    op.create_index("ix_skill_store_reports_listing", "skill_store_reports", ["listing_id"])
    op.create_index("ix_skill_store_reports_created", "skill_store_reports", ["created_at"])

    op.create_index(
        "ix_skill_store_listings_current_version_id",
        "skill_store_listings",
        ["current_version_id"],
    )
    op.create_foreign_key(
        "fk_skill_store_listings_current_version_id",
        "skill_store_listings",
        "skill_store_versions",
        ["current_version_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_skill_store_listings_source_document_id",
        "skill_store_listings",
        "documents",
        ["source_document_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_foreign_key(
        "fk_skill_store_versions_listing_id",
        "skill_store_versions",
        "skill_store_listings",
        ["listing_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_skill_store_installs_listing_id",
        "skill_store_installs",
        "skill_store_listings",
        ["listing_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_skill_store_installs_version_id",
        "skill_store_installs",
        "skill_store_versions",
        ["version_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_skill_store_installs_document_id",
        "skill_store_installs",
        "documents",
        ["document_id"],
        ["id"],
        ondelete="CASCADE",
    )
    op.create_foreign_key(
        "fk_skill_store_reports_listing_id",
        "skill_store_reports",
        "skill_store_listings",
        ["listing_id"],
        ["id"],
        ondelete="CASCADE",
    )
