"""Схемы компании: чтение, создание, обновление описания."""
from datetime import datetime
from typing import Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, HttpUrl, field_serializer


class InvestorMessage(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    kind: Literal["comment", "warning"]
    text: str = Field(min_length=1, max_length=1500)
    source: Optional[HttpUrl] = None


class DividendCell(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    # Пустое значение означает крест, не нулевую доходность.
    percent: Optional[float] = Field(ge=0, allow_inf_nan=False)
    note: str = Field(min_length=1, max_length=500)


class NoticeMessages(BaseModel):
    model_config = ConfigDict(extra="forbid")
    messages: list[InvestorMessage] = Field(max_length=10)


class InvestorNotices(NoticeMessages):
    dividend_pause: Optional[str] = None  # первоначальная отметка PLZL
    dividend_cells: dict[str, DividendCell] = Field(default_factory=dict)


class Company(BaseModel):
    """Схема для компании из Tinkoff Invest API"""
    investor_notices: Optional[InvestorNotices] = None
    id: Optional[int] = None  # ID из базы данных (может отсутствовать при создании)
    figi: str  # FIGI - уникальный идентификатор инструмента
    ticker: str  # Тикер
    name: str  # Название компании
    isin: str # ISIN для связи с MOEX
    sector: Optional[str] = None  # Сектор
    # Профиль порогов, закреплённый аналитиком (см. /companies/sector-profiles).
    # Пусто → определяется автоматически по сектору.
    sector_profile_key: Optional[str] = None
    company_type: str = "industrial"  # метод анализа: industrial|lender|insurance|holding|hybrid
    currency: str  # Валюта
    lot: int  # Размер лота
    api_trade_available_flag: bool = False  # Доступность для торговли через API
    brand_logo_url: Optional[str] = None  # URL логотипа (CDN Т-Банка)
    brand_color: Optional[str] = None  # Основной цвет бренда (#RRGGBB)
    # Тикер представляет привилегированные акции (см. модель Company)
    is_preferred_share: bool = False
    # Прежние тикеры: [{"ticker": "YNDX", "until": "2024-07-07"}, …].
    # Нужны, чтобы найти котировку за период, когда бумага звалась иначе.
    former_tickers: Optional[list] = None
    # Дробления акций: [{"date": "2026-04-17", "ratio": 10}, …]. Нужны, чтобы
    # перевести сегодняшний выпуск Мосбиржи в тогдашний.
    share_splits: Optional[list] = None
    business_description: Optional[str] = None
    business_description_source: Optional[str] = None  # manual | llm
    business_description_updated_at: Optional[Union[datetime, str]] = None

    class Config:
        from_attributes = True  # Для SQLAlchemy моделей

    @field_serializer('business_description_updated_at')
    def serialize_business_description_updated_at(
        self, v: Optional[Union[datetime, str]]
    ) -> Optional[str]:
        if v is None:
            return None
        if isinstance(v, datetime):
            return v.isoformat()
        return str(v)


class CompanyDescriptionUpdate(BaseModel):
    """Тело PATCH /companies/{id}/description — ручное описание аналитиком."""
    business_description: Optional[str] = None


class CompanyCreate(BaseModel):
    figi: str
    ticker: str
    name: str
    isin: str
    sector: Optional[str] = None
    sector_profile_key: Optional[str] = None
    currency: str = "RUB"
    lot: int = 1
    api_trade_available_flag: bool = False
    dividend_start_year: Optional[int] = None  # Год начала выплаты дивидендов
    brand_logo_url: Optional[str] = None
    brand_color: Optional[str] = None
    # Тикер представляет привилегированные акции. При синхронизации из
    # T-Invest автодетектится по суффиксу «P»; вручную правится через PATCH.
    is_preferred_share: Optional[bool] = None


# ---------------------------------------------------------------------------
# Company with current price
# ---------------------------------------------------------------------------

class CompanyWithPrice(BaseModel):
    """Расширенная схема компании с текущей ценой."""
    id: int
    figi: str
    ticker: str
    name: str
    isin: Optional[str] = None
    sector: Optional[str] = None
    currency: str
    lot: int
    current_price: Optional[float] = None
    price_updated_at: Optional[datetime] = None

    class Config:
        from_attributes = True
