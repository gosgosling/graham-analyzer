"""Публичные комментарии и отметка о приостановке дивидендов."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "q2f3a4b5c6d7"
down_revision = "p1e2f3a4b5c6"
branch_labels = None
depends_on = None


def upgrade():
    column = sa.Column("investor_notices", JSONB().with_variant(sa.JSON(), "sqlite"))
    op.add_column("companies", column)
    companies = sa.table("companies", sa.column("ticker", sa.String), sa.column(column.name, column.type))
    # Перенос прежнего предупреждения в редактируемые данные.
    op.execute(companies.update().where(companies.c.ticker == "PLZL").values(investor_notices={
        "messages": [{
            "kind": "warning",
            "text": "Руководство «Полюса» рекомендовало приостановить дивиденды до 2030 года. "
                    "9 июля 2026 года совет директоров принял рекомендацию к сведению. "
                    "Опорная оценка учитывает прошлые дивиденды и крупный выкуп акций в 2023 году. "
                    "Если выплаты сократятся, оценка может оказаться завышенной.",
            "source": "https://polyus.com/ru/media/press-releases/proizvodstvennye-i-finansovye-rezultaty-za-1-polugodie-2026-goda/",
        }],
        "dividend_pause": "Руководство «Полюса» рекомендовало приостановить дивиденды до 2030 года. "
                          "Совет директоров принял рекомендацию к сведению.",
    }))


def downgrade():
    op.drop_column("companies", "investor_notices")
