import json

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.models.company import Company
from app.routers.companies_router import DividendEdit, edit_dividend_cell, replace_investor_notices
from app.schemas.company import InvestorNotices, NoticeMessages
from app.utils.admin_guard import needs_admin


def test_publish_and_clear():
    assert needs_admin("PUT", "/companies/84/investor-notices")
    engine = sa.create_engine("sqlite://")
    Company.__table__.create(engine)
    with Session(engine) as db:
        db.add(Company(id=84, ticker="PLZL", figi="PLZL", name="Полюс", isin="PLZL"))
        db.commit()
        assert needs_admin("PUT", "/companies/84/dividend-cells/ltm")
        company = db.get(Company, 84)
        company.investor_notices = {"messages": [], "dividend_pause": "До 2030 года"}
        db.commit()
        data = NoticeMessages(messages=[dict(kind="comment", text="Текст", source="https://example.org/")])
        replace_investor_notices(84, data, db)
        edit_dividend_cell(84, DividendEdit(cell=dict(percent=6.81, note="Выплата")), "2025", db)
        saved = db.get(Company, 84).investor_notices
        assert saved["messages"] == data.model_dump(mode="json")["messages"]
        assert saved["dividend_cells"]["ltm"] == {"percent": None, "note": "До 2030 года"}
        assert saved["dividend_cells"]["2025"]["percent"] == 6.81
        replace_investor_notices(84, NoticeMessages(messages=[]), db)
        edit_dividend_cell(84, DividendEdit(cell=None), "ltm", db)
        assert set(company.investor_notices["dividend_cells"]) == {"2025"}
        edit_dividend_cell(84, DividendEdit(cell=None), "2025", db)
        assert company.investor_notices is None


@pytest.mark.parametrize("item", [dict(kind="warning", text="  "), dict(kind="other", text="x"),
                                  dict(kind="comment", text="abc", source="javascript:alert(1)")])
def test_invalid_message(item):
    with pytest.raises(ValidationError):
        InvestorNotices(messages=[item], dividend_pause=None)


def test_migration_seeds_only_polyus():
    from pathlib import Path
    import runpy
    script = Path(__file__).parents[1] / "alembic/versions/q2f3a4b5c6d7_company_notices.py"
    with sa.create_engine("sqlite://").begin() as conn:
        conn.exec_driver_sql("CREATE TABLE companies (ticker TEXT)")
        conn.exec_driver_sql("INSERT INTO companies VALUES ('PLZL'), ('OTHER')")
        with Operations.context(MigrationContext.configure(conn)):
            migration = runpy.run_path(str(script))
            migration["upgrade"]()
            rows = dict(conn.exec_driver_sql("SELECT ticker, investor_notices FROM companies").all())
            assert rows["OTHER"] is None
            notices = InvestorNotices.model_validate(json.loads(rows["PLZL"]))
            assert "2030" in notices.dividend_pause
            assert notices.messages[0].kind == "warning"
            migration["downgrade"]()


def test_market_dividend_display():
    from types import SimpleNamespace
    from app.services.companies.dividend_display import ltm_dividend

    company = SimpleNamespace(investor_notices={"dividend_pause": "Пауза до 2030 года"})
    assert ltm_dividend(company, 19.58) == {"dividend_yield": None, "dividend_note": "Пауза до 2030 года"}
    cells = {"2025": {"percent": None, "note": "За прошлый год"}}
    company.investor_notices = {"dividend_cells": cells}
    assert ltm_dividend(company, 19.58) == {"dividend_yield": 19.58, "dividend_note": None}
    cells["ltm"] = {"percent": None, "note": "Выплаты приостановлены"}
    assert ltm_dividend(company, 19.58) == {"dividend_yield": None, "dividend_note": "Выплаты приостановлены"}
    cells["ltm"] = {"percent": 5.2, "note": "Уточнено"}
    assert ltm_dividend(company, 19.58) == {"dividend_yield": 5.2, "dividend_note": "Уточнено"}
