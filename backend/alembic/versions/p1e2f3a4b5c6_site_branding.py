"""Общая эмблема сайта."""
import sqlalchemy as sa
from alembic import op

revision = "p1e2f3a4b5c6"
down_revision = "o0d1e2f3a4b5"
branch_labels = None
depends_on = None


def upgrade():
    table = op.create_table(
        "site_branding",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("emblem", sa.String, nullable=False),
    )
    op.bulk_insert(table, [{"id": 1, "emblem": "bars"}])


def downgrade():
    op.drop_table("site_branding")
