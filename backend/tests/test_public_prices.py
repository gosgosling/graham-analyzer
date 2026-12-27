from datetime import date, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models.company import Company
from app.models.corporate_event import CorporateEvent
from app.models.stock_price import StockPrice
from app.routers.market_router import daily_prices


def test_common_prices_exclude_other_currencies_and_merge_splits():
    engine = create_engine("sqlite://")
    for model in (Company, CorporateEvent, StockPrice):
        model.__table__.create(engine)
    today = date.today()
    with Session(engine) as db:
        db.add_all([
            Company(id=1, ticker="TEST", figi="TEST", name="Test", currency="RUB",
                    share_splits=[{"date": today.isoformat(), "ratio": 2}]),
            Company(id=2, ticker="US", figi="US", name="US", currency="USD"),
            CorporateEvent(company_id=1, date=today, kind="split", value=3),
            StockPrice(company_id=1, date=today, price=123),
            StockPrice(company_id=1, date=today - timedelta(days=1200), price=20),
        ])
        db.commit()
        assert daily_prices.__wrapped__(db) == {
            "TEST": {"sector": None, "prices": [(today.isoformat(), 123)],
                     "splits": [{"date": today.isoformat(), "ratio": 2}]}
        }
