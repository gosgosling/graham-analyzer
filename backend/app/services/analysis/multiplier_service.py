"""
Сервис расчёта и кэширования мультипликаторов.

Логика LTM (Last Twelve Months) для потоковых показателей (P&L, Cash Flow):
    1. Последний отчёт — годовой → LTM = этот год (FY).
    2. Последний отчёт — промежуточный (полугодовой / квартальный, YTD):
       LTM = FY_{N-1} + YTD_N − YTD_{N-1}
       (напр. H1_2026 + FY2025 − H1_2025 → июль 2025 – июнь 2026;
       9М_2026 + FY2025 − 9М_2025 → октябрь 2025 – сентябрь 2026).
    3. Промежуточный отчёт за 4 квартала (YTD = весь год) — это и есть FY.
    4. Иначе — последний годовой отчёт целиком.
    5. Если ни того, ни другого нет — LTM не считается.

Промежуточные отчёты эмитенты публикуют нарастающим итогом (YTD): «6 месяцев»,
«9 месяцев». Складывать их между собой нельзя — 3М + 9М посчитает первый
квартал дважды, а четвёртый потеряет. Поэтому единственный способ получить
скользящий год из промежуточного отчёта — формула из пункта 2; когда данных
для неё не хватает, берётся годовой отчёт, а не суррогат из сумм.

Балансовые показатели (активы, капитал, долг, cash) — всегда из самого
свежего отчёта (latest), без LTM-агрегации.
"""
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional, List, Dict, Tuple

from sqlalchemy.orm import Session, joinedload

from app.models.financial_report import FinancialReport
from app.models.multiplier import Multiplier
from app.models.stock_price import StockPrice
from app.models.company import Company
from app.models.enums import PeriodType
from app.services.analysis.calc_multipliers import calculate_multipliers
from app.services.share_splits import (
    align_report_scale, company_splits, current_share_count, report_split_factor, shares_factor,
    today_share_count,
)
from app.models.enums import CompanyType
from app.services.analysis.fcf import compute_banking_flow, compute_core_fcf, compute_fcf
from app.services.analysis.sector_profiles import (
    profile_to_dict,
    resolve_profile,
)
from app.services.analysis.bank_metrics import (
    bank_metric_hint,
    compute_bank_metrics,
    evaluate_all,
)
from app.services.analysis.periods import is_full_year
from app.services.analysis.share_counts import (
    compute_circulation_shares,
    resolve_shares_for_multipliers,
    resolve_shares_cap_basis,
)
from app.utils.currency_converter import convert_to_rub

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# LTM helpers
# ---------------------------------------------------------------------------

def _to_float(value) -> Optional[float]:
    return float(value) if value is not None else None


def _convert(value, currency: str, rate: Optional[float]) -> Optional[float]:
    return convert_to_rub(_to_float(value), currency, rate)


_LTM_FLOW_ATTRS: Tuple[str, ...] = (
    "net_income",
    "revenue",
    "dividends_per_share",
    "special_dividends_per_share",
    "operating_cash_flow",
    "capex",
    "lease_principal",
    "lease_interest",
    "interest_paid",
    "debt_principal",
    "interest_received",
)
# operating_expenses здесь ради Cost-to-Income: он должен считаться по той же
# паре периодов, что и выручка, иначе полугодовой отчёт делает банк вдвое
# эффективнее на бумаге. provisions и interest_expense — ради стоимости риска
# и фондирования: их тоже делят на баланс, и полугодие без пары исказило бы
# результат.
_LTM_BANK_ATTRS: Tuple[str, ...] = (
    "net_interest_income",
    "fee_commission_income",
    "operating_expenses",
    "provisions",
    "interest_expense",
)


_DIVIDEND_ATTRS = ("dividends_per_share", "special_dividends_per_share")


def _field_rub(report: FinancialReport, attr: str) -> Optional[float]:
    if attr in _DIVIDEND_ATTRS and not getattr(report, "dividends_paid", False):
        return None
    val = getattr(report, attr, None)
    if val is None:
        return None
    return _convert(val, report.currency, _to_float(report.exchange_rate))


def _flow_fields_rub(
    report: FinancialReport,
    is_bank: bool = False,
    splits: Any = None,
) -> Dict[str, Optional[float]]:
    """Потоковые поля одного отчёта за полный год — как есть, без агрегации.

    Банковские поля собираются всегда, а не только для report_type='bank':
    у гибрида финсегмент живёт внутри обычной отчётности, и его портфель с
    резервами тоже нужен в LTM. У промышленной компании эти поля пустые,
    поэтому лишними значениями это не оборачивается.
    """
    attrs = _LTM_FLOW_ATTRS + _LTM_BANK_ATTRS
    out: Dict[str, Optional[float]] = {}
    for attr in attrs:
        # Чтение не меняем: пустой дивиденд при dividends_paid=False здесь
        # должен остаться пустым, а не стать нулём — это проверяет отдельный
        # тест. Дробление лишь переводит уже прочитанное в сегодняшнюю шкалу.
        value = _field_rub(report, attr)
        if attr in _PER_SHARE_ATTRS and splits:
            value = _to_today_scale(value, report, splits)
        out[attr] = value
    return out


def _covers_full_year(report: FinancialReport) -> bool:
    """YTD за четыре квартала — это уже год, отдельная агрегация не нужна."""
    return (
        report.period_type == PeriodType.QUARTERLY
        and report.fiscal_quarter == 4
    )


# Дивидендные поля: у них пустота означает не «неизвестно», а «не было»,
# если отчёт это прямо утверждает флагом.
_DIVIDEND_ATTRS = ("dividends_per_share", "special_dividends_per_share")


def _dividend_field(report: FinancialReport, attr: str) -> Optional[float]:
    """Дивиденд периода с учётом флага «выплачивались».

    У годового плательщика промежуточные отчёты дивиденда не несут, и поле
    остаётся пустым. Для суммы LTM это фатально: одно пустое слагаемое из трёх
    обнуляло весь дивиденд, и Лукойл с десятью годами непрерывных выплат
    показывал «дивиденды не выплачивались».

    Флаг `dividends_paid = False` — это утверждение «в этом периоде выплат не
    было», то есть ноль. Пустое поле при `dividends_paid = True` остаётся
    неизвестностью: тогда сумму считать нельзя.
    """
    value = _field_rub(report, attr)
    if value is not None:
        return value
    return 0.0 if getattr(report, "dividends_paid", None) is False else None


# Сколько последних полных лет смотрим на привычку платить. Семь — компромисс
# между «успела смениться политика» и «хватает точек, чтобы говорить о тенденции».
DIVIDEND_TREND_YEARS = 7
# Доля лет с выплатой, начиная с которой компания считается регулярным
# плательщиком. Пять из семи: пропуск одного-двух лет привычки не отменяет.
REGULAR_PAYER_SHARE = 0.7
# Сколько лет молчания превращают «нерегулярно платит» в «не платит».
# Три года — это уже не пропуск, а смена политики.
DIVIDEND_STOPPED_YEARS = 3


def dividend_trend(db: Session, company_id: int) -> Dict[str, Optional[float]]:
    """Привычка компании платить дивиденды — по годовым отчётам.

    Нужна, чтобы отличить «не платит» от «в это окно не попало». Пустая
    дивидендная доходность у Лукойла и у Озона означает разное: первый платит
    десять лет подряд, второй начал только в 2025-м. Показывать их одинаковым
    прочерком — терять единственное, что тут важно.

    Возвращает долю лет с выплатой, последний известный дивиденд и его год.
    """
    rows = (
        db.query(FinancialReport)
        .filter(
            FinancialReport.company_id == company_id,
            FinancialReport.period_type == PeriodType.ANNUAL,
        )
        .order_by(FinancialReport.fiscal_year.desc())
        .limit(DIVIDEND_TREND_YEARS)
        .all()
    )
    if not rows:
        return {
            "dividend_years_total": 0,
            "dividend_years_paid": 0,
            "dividend_years_since_last": None,
            "dividend_is_regular": None,
            "dividend_last_per_share": None,
            "dividend_last_year": None,
        }

    paid = 0
    last_value: Optional[float] = None
    last_year: Optional[int] = None
    for row in rows:
        dps = _to_float(row.dividends_per_share)
        has = bool(row.dividends_paid) or (dps is not None and dps > 0)
        if has:
            paid += 1
            if last_year is None:
                last_value, last_year = dps, int(row.fiscal_year)

    total = len(rows)
    latest_year = int(rows[0].fiscal_year)
    # Сколько полных лет прошло с последней выплаты. Это важнее доли: у
    # Газпрома три года из семи с выплатами, но последняя была за 2022-й, и
    # называть такое «нерегулярными выплатами» — вводить в заблуждение.
    # Компания не платит, а не платит нестабильно.
    since_last = None if last_year is None else latest_year - last_year
    return {
        "dividend_years_total": total,
        "dividend_years_paid": paid,
        "dividend_years_since_last": since_last,
        "dividend_is_regular": paid / total >= REGULAR_PAYER_SHARE,
        "dividend_last_per_share": last_value,
        "dividend_last_year": last_year,
    }


# Поля «на акцию»: их нельзя складывать между отчётами разного масштаба.
# Остальные — суммы в рублях, дробление их не трогает.
_PER_SHARE_ATTRS = _DIVIDEND_ATTRS


def _to_today_scale(
    value: Optional[float],
    report: FinancialReport,
    splits: Any,
) -> Optional[float]:
    """Показатель на акцию из масштаба отчёта — в сегодняшний.

    Дивиденд хранится так, как был объявлен: у Т-Технологий за 2025 год это
    149 ₽ на акцию до дробления 10:1. Цена в текущем мультипликаторе — уже
    сегодняшняя, 261 ₽ после дробления. Сложить их напрямую значит получить
    доходность 57% там, где она 5,7%.

    Делим на то, во сколько раз выпуск вырос ПОСЛЕ даты отчёта. Сама запись
    в базе не меняется: соглашение проекта — хранить как было тогда, а
    приводить к общей шкале в момент расчёта.
    """
    if value is None:
        return None
    factor = report_split_factor(splits, report.report_date, _report_shares(report),
                                 getattr(splits, "current_shares", None))
    return value if factor == 1.0 else value / factor


class _Splits(list):
    """Дробления компании плюс нынешнее число акций — по нему видно, какие
    отчёты эмитент уже пересчитал в новую шкалу (см. report_split_factor)."""

    current_shares: Optional[float] = None


def _aligned_price_and_shares(
    db: Session, company: Optional[Company], report: FinancialReport,
) -> Tuple[Optional[float], Optional[int]]:
    """Цена (в рублях) и акции отчёта в одной шкале — или (None, None), если
    приводить нечего и расчёт берёт их из отчёта как есть.

    Отчёт при этом не меняется: если в нём смесь шкал (цена тогдашняя, акции
    нынешние — так бывает после дробления), выравнивается только расчёт.
    См. share_splits.align_report_scale.
    """
    if company is None or report.report_date is None:
        return None, None
    splits = company_splits(db, company)
    factor = shares_factor(splits, report.report_date)
    if factor == 1.0:
        return None, None
    price = _convert(report.price_per_share, report.currency, _to_float(report.exchange_rate)) \
        if report.price_per_share is not None else None
    shares = resolve_shares_for_multipliers(report)
    traded = (
        db.query(StockPrice.price)
        .filter(StockPrice.company_id == company.id, StockPrice.date <= report.report_date,
                StockPrice.date >= report.report_date - timedelta(days=14))
        .order_by(StockPrice.date.desc())
        .first()
    )
    aligned_price, aligned_shares = align_report_scale(
        price, shares, factor, float(traded[0]) if traded else None,
        current_share_count(db, company.id, splits),
    )
    if aligned_price == price and aligned_shares == shares:
        return None, None
    logger.info("%s %s: цена и акции отчёта приведены к одной шкале (%s → %s, %s → %s)",
                company.ticker, report.report_date, price, aligned_price, shares, aligned_shares)
    return aligned_price, int(round(aligned_shares)) if aligned_shares else None


def _report_shares(report: FinancialReport) -> Optional[float]:
    shares = report.shares_outstanding or report.shares_issued
    return float(shares) if shares else None


def _ltm_formula_field(
    current: FinancialReport,
    prior_fy: FinancialReport,
    prior_ytd: FinancialReport,
    attr: str,
    splits: Any = None,
) -> Optional[float]:
    read = _dividend_field if attr in _DIVIDEND_ATTRS else _field_rub
    cur = read(current, attr)
    fy = read(prior_fy, attr)
    ytd = read(prior_ytd, attr)
    if cur is None or fy is None or ytd is None:
        return None
    if attr in _PER_SHARE_ATTRS and splits:
        # Каждое слагаемое приводится к сегодняшней шкале по СВОЕЙ дате:
        # годовой отчёт может быть до дробления, а полугодовой — после.
        cur = _to_today_scale(cur, current, splits)
        fy = _to_today_scale(fy, prior_fy, splits)
        ytd = _to_today_scale(ytd, prior_ytd, splits)
        if cur is None or fy is None or ytd is None:
            return None
    return round(cur + fy - ytd, 6 if attr in _PER_SHARE_ATTRS else 2)


def _ltm_from_interim_formula(
    current: FinancialReport,
    prior_fy: FinancialReport,
    prior_ytd: FinancialReport,
    attrs: Tuple[str, ...],
    splits: Any = None,
) -> Dict[str, Optional[float]]:
    return {
        attr: _ltm_formula_field(current, prior_fy, prior_ytd, attr, splits)
        for attr in attrs
    }


def _find_matching_report(
    db: Session,
    company_id: int,
    *,
    period_type: PeriodType,
    fiscal_year: int,
    fiscal_quarter: Optional[int],
    anchor: FinancialReport,
) -> Optional[FinancialReport]:
    q = (
        db.query(FinancialReport)
        .filter(
            FinancialReport.company_id == company_id,
            FinancialReport.period_type == period_type,
            FinancialReport.fiscal_year == fiscal_year,
            FinancialReport.accounting_standard == anchor.accounting_standard,
            FinancialReport.consolidated == anchor.consolidated,
        )
    )
    if fiscal_quarter is None:
        q = q.filter(FinancialReport.fiscal_quarter.is_(None))
    else:
        q = q.filter(FinancialReport.fiscal_quarter == fiscal_quarter)
    return q.first()


class ComparativeView:
    """Прошлый период глазами свежего отчёта.

    Если у свежего промежуточного отчёта заполнена сравнительная колонка
    (`comparative`), для LTM берутся её значения, а не строка прошлого периода:
    строка хранит опубликованное тогда, а LTM по свежему отчёту должен вычитать
    сопоставимое — тот же периметр, что и в текущей колонке. Поле, которого в
    колонке нет, читается из строки прошлого периода, как прежде.

    Представление, а не копия: формулы LTM читают отчёт через `getattr`, и им
    всё равно, строка перед ними или колонка другого документа.
    """

    def __init__(self, current: FinancialReport, base: Optional[FinancialReport]):
        self._values = dict(current.comparative or {})
        self._base = base
        self._current = current

    def __getattr__(self, name: str):
        if name in self._values:
            return self._values[name]
        if self._base is not None:
            return getattr(self._base, name)
        # Строки прошлого периода нет — всё, чего нет в колонке, пусто, а
        # служебное берётся из свежего документа: валюта у колонок одна.
        if name in ("currency", "exchange_rate", "report_type",
                    "accounting_standard", "consolidated", "period_type",
                    "fiscal_quarter"):
            return getattr(self._current, name)
        if name == "fiscal_year":
            return self._current.fiscal_year - 1
        if name == "report_date":
            date_ = self._current.report_date
            return date_.replace(year=date_.year - 1) if date_ else None
        return None


def comparative_prior(current: FinancialReport,
                      prior: Optional[FinancialReport]) -> Optional[Any]:
    """Прошлый период для LTM: колонка свежего отчёта, если она есть."""
    if getattr(current, "comparative", None):
        return ComparativeView(current, prior)
    return prior


def _interim_ltm_source_label(report: FinancialReport) -> str:
    if report.period_type == PeriodType.SEMI_ANNUAL:
        return "semi_annual_derived"
    if report.period_type == PeriodType.QUARTERLY and report.fiscal_quarter:
        return f"quarterly_{report.fiscal_quarter}_derived"
    return "interim_derived"


def _try_interim_ltm(
    db: Session,
    company_id: int,
    latest: FinancialReport,
    splits: Any = None,
    as_of: Optional[date] = None,
) -> Optional[Tuple[Dict[str, Optional[float]], str]]:
    """LTM = prior FY + current YTD − prior-year same YTD (если все три отчёта есть)."""
    if latest.period_type == PeriodType.ANNUAL:
        return None

    prior_fy = _find_matching_report(
        db,
        company_id,
        period_type=PeriodType.ANNUAL,
        fiscal_year=latest.fiscal_year - 1,
        fiscal_quarter=None,
        anchor=latest,
    )
    prior_ytd = _find_matching_report(
        db,
        company_id,
        period_type=PeriodType(latest.period_type),
        fiscal_year=latest.fiscal_year - 1,
        fiscal_quarter=latest.fiscal_quarter,
        anchor=latest,
    )
    if as_of is not None:
        from app.utils.disclosure import disclosed_on
        if prior_fy is not None and disclosed_on(prior_fy) > as_of:
            return None
        if prior_ytd is not None and disclosed_on(prior_ytd) > as_of:
            prior_ytd = None
    prior_ytd = comparative_prior(latest, prior_ytd)
    if prior_fy is None or prior_ytd is None:
        return None

    # Банковские потоки собираем для любой компании: у гибрида финсегмент
    # сидит внутри обычной отчётности, а у промышленной эти поля пустые.
    flow = _ltm_from_interim_formula(
        latest, prior_fy, prior_ytd, _LTM_FLOW_ATTRS + _LTM_BANK_ATTRS, splits
    )
    _carry_annual_dividends(flow, prior_fy, splits)
    return flow, _interim_ltm_source_label(latest)


def _carry_annual_dividends(
    flow: Dict[str, Optional[float]],
    prior_fy: FinancialReport,
    splits: Any = None,
) -> None:
    """Дивиденд LTM промежуточного отчёта без промежуточных дивидендов — годовой.

    Дивиденд записывается в год, за который начислен, поэтому в полугодовом
    отчёте сумма на акцию обычно пуста, а флаг «выплачивались» может стоять:
    в полугодии заплатили за прошлый год. Формула «текущий YTD + год −
    прошлый YTD» видит в пустом поле неизвестность и обнуляет весь дивиденд —
    и у Яндекса, НМТП, Совкомфлота пропадала дивидендная доходность, как только
    появлялись полугодовые отчёты.

    Без промежуточных сумм остаётся считать их равными, и формула сводится к
    дивиденду последнего полного года: доходность года отнесена к нынешней
    цене. Если промежуточные дивиденды известны, формула их учитывает.
    """
    for attr in _DIVIDEND_ATTRS:
        if flow.get(attr) is not None:
            continue
        value = _dividend_field(prior_fy, attr)
        if value is not None and splits:
            value = _to_today_scale(value, prior_fy, splits)
        flow[attr] = value


def _flow_to_ltm_payload(flow: Dict[str, Optional[float]]) -> Dict[str, Optional[float]]:
    return {
        "ltm_net_income": flow.get("net_income"),
        "ltm_revenue": flow.get("revenue"),
        "ltm_dividends_per_share": flow.get("dividends_per_share"),
        "ltm_special_dividends_per_share": flow.get("special_dividends_per_share"),
        "ltm_operating_cash_flow": flow.get("operating_cash_flow"),
        "ltm_capex": flow.get("capex"),
        "ltm_lease_principal": flow.get("lease_principal"),
        "ltm_lease_interest": flow.get("lease_interest"),
        "ltm_interest_paid": flow.get("interest_paid"),
        "ltm_debt_principal": flow.get("debt_principal"),
        "ltm_interest_received": flow.get("interest_received"),
        "ltm_net_interest_income": flow.get("net_interest_income"),
        "ltm_fee_commission_income": flow.get("fee_commission_income"),
        "ltm_operating_expenses": flow.get("operating_expenses"),
        "ltm_provisions": flow.get("provisions"),
        "ltm_interest_expense": flow.get("interest_expense"),
    }


def _company_reports(db: Session, company_id: int) -> list[FinancialReport]:
    return db.query(FinancialReport).filter(
        FinancialReport.company_id == company_id,
    ).order_by(FinancialReport.report_date.desc(), FinancialReport.id.desc()).all()


def get_ltm_data(db: Session, company_id: int, as_of: Optional[date] = None,
                 *, reports: Optional[list[FinancialReport]] = None) -> Optional[Dict]:
    """
    Вычисляет LTM финансовые данные для компании.

    Возвращает словарь:
        ltm_net_income       — чистая прибыль LTM (в валюте отчёта, конвертируется позже)
        ltm_revenue          — выручка LTM
        ltm_dividends_per_share — дивиденды на акцию LTM
        balance_report       — последний отчёт с балансовыми данными (объект FinancialReport)
        source               — "annual" | "semi_annual_derived" | "quarterly_3_derived" |
                               "ytd_full_year" | "insufficient"
    Все суммы в рублях (после конвертации).
    Если данных нет — возвращает None.

    ⚠️ Промежуточные отчёты должны содержать накопительные (YTD) значения
    за период с начала года — как в публикуемой отчётности эмитента.
    """
    from app.utils.disclosure import disclosed_on

    # Те же правила раскрытия, что в оценке и на историческом графике.
    # Загруженная строка без даты публикации ещё не задаёт дату доступности:
    # используем общий запасной лаг, а не берём её из будущего.
    as_of = as_of or date.today()
    if reports is None:
        reports = _company_reports(db, company_id)
    available = [r for r in reports if disclosed_on(r) <= as_of]
    latest = available[0] if available else None
    annual = next((r for r in available if r.period_type == PeriodType.ANNUAL
                   and r.accounting_standard == latest.accounting_standard
                   and r.consolidated == latest.consolidated), None)

    if latest is None:
        return None

    # Дробления нужны, чтобы привести показатели НА АКЦИЮ к одной шкале:
    # LTM складывает отчёты, часть которых может быть до дробления, а цена
    # в текущем мультипликаторе — уже после.
    company = db.get(Company, company_id)
    splits = _Splits(company_splits(db, company)) if company else None
    if splits is not None:
        splits.current_shares = current_share_count(db, company_id, splits)

    is_bank = getattr(latest, "report_type", "general") == "bank"
    source: str
    flow: Dict[str, Optional[float]]

    if latest.period_type == PeriodType.ANNUAL:
        flow = _flow_fields_rub(latest, is_bank, splits)
        source = "annual"
    else:
        interim = _try_interim_ltm(db, company_id, latest, splits, as_of=as_of)
        if interim is not None:
            flow, source = interim
        elif _covers_full_year(latest):
            flow = _flow_fields_rub(latest, is_bank, splits)
            source = "ytd_full_year"
        elif annual is not None:
            # Свежий YTD без прошлогодней пары в LTM не превращается: берём
            # последний полный год. Он устарел, но это честные 12 месяцев.
            flow = _flow_fields_rub(annual, is_bank, splits)
            source = "annual"
        else:
            # Остались только промежуточные отчёты: 9 месяцев — это не год, а
            # сумма YTD-отчётов между собой считает одни кварталы дважды.
            # Лучше пустой мультипликатор, чем правдоподобно неверный.
            flow = {attr: None for attr in _LTM_FLOW_ATTRS + _LTM_BANK_ATTRS}
            source = "insufficient"
            logger.info(
                "LTM для company_id=%s не посчитан: есть только промежуточные "
                "отчёты (последний — %s %s), годового нет.",
                company_id,
                latest.period_type,
                latest.fiscal_year,
            )

    payload = _flow_to_ltm_payload(flow)
    return {
        **payload,
        "balance_report": latest,
        "source": source,
    }


# ---------------------------------------------------------------------------
# Multiplier calculation & persistence
# ---------------------------------------------------------------------------

def _previous_comparable_report(
    db: Session, report: FinancialReport
) -> Optional[FinancialReport]:
    """Предыдущий отчёт того же типа периода — для приростов баланса.

    Приросты (депозиты, кредиты) считаются только между сопоставимыми
    периодами: разница между полугодием и годом дала бы бессмыслицу.
    """
    return (
        db.query(FinancialReport)
        .filter(
            FinancialReport.company_id == report.company_id,
            FinancialReport.period_type == report.period_type,
            FinancialReport.report_date < report.report_date,
        )
        .order_by(FinancialReport.report_date.desc())
        .first()
    )


_BANKING_CF_ATTRS = ("cf_customer_deposits", "cf_customer_loans", "cf_other_float")


class _NoBankingCashFlow:
    """Отчёт без строк ОДДС финсегмента — для расчёта по приросту остатков."""

    def __init__(self, report: FinancialReport):
        self._report = report

    def __getattr__(self, name: str):
        if name in _BANKING_CF_ATTRS:
            return None
        return getattr(self._report, name)


def _ltm_banking_flow(
    db: Session,
    balance_report: FinancialReport,
) -> Tuple[Optional[float], Optional[str]]:
    """Приток финсегмента за те же двенадцать месяцев, что и LTM-поток.

    Строки ОДДС промежуточного отчёта — это полгода (или девять месяцев), а
    вычитаются они из операционного потока за двенадцать. Поэтому они
    собираются той же формулой, что и поток: текущий YTD + прошлый год −
    прошлогодний YTD. Не собралась ни одна строка — прирост остатков за год
    к тому же периоду прошлого года: он тоже двенадцатимесячный.
    """
    prior_fy = _find_matching_report(
        db, balance_report.company_id, period_type=PeriodType.ANNUAL,
        fiscal_year=balance_report.fiscal_year - 1, fiscal_quarter=None,
        anchor=balance_report,
    )
    prior_ytd = comparative_prior(balance_report, _find_matching_report(
        db, balance_report.company_id, period_type=PeriodType(balance_report.period_type),
        fiscal_year=balance_report.fiscal_year - 1,
        fiscal_quarter=balance_report.fiscal_quarter, anchor=balance_report,
    ))
    if prior_fy is not None and prior_ytd is not None:
        parts = [
            _ltm_formula_field(balance_report, prior_fy, prior_ytd, attr)
            for attr in _BANKING_CF_ATTRS
        ]
        # Строка, которой нет ни в одном из трёх отчётов, — просто ноль;
        # строка, которой нет только в части из них, делает сумму неизвестной.
        present = [
            attr for attr in _BANKING_CF_ATTRS
            if any(getattr(r, attr, None) is not None
                   for r in (balance_report, prior_fy, prior_ytd))
        ]
        if present and all(
            part is not None for attr, part in zip(_BANKING_CF_ATTRS, parts) if attr in present
        ):
            return round(sum(p for p in parts if p is not None), 3), "cash_flow"

    previous = _previous_comparable_report(db, balance_report)
    banking_flow, basis = compute_banking_flow(_NoBankingCashFlow(balance_report), previous)
    if banking_flow is None:
        return None, None
    rate = _to_float(balance_report.exchange_rate)
    return _convert(banking_flow, balance_report.currency, rate), basis


def _hybrid_banking_flow(
    db: Session,
    company: Company,
    balance_report: FinancialReport,
    ltm: bool = False,
) -> Tuple[Optional[float], Optional[str]]:
    """Приток от роста клиентских остатков, млн ₽, и его основание.

    У компании со встроенным финбизнесом (Яндекс) и у биржи операционный поток включает
    прирост клиентских депозитов — чужие деньги, которые нельзя раздать
    акционерам. Считается до мультипликаторов: от этой величины зависит, по
    какому потоку строятся P/FCF, ND/FCF и FCF/NI. Для остальных типов
    компаний очистка не нужна — возвращаем None, и база остаётся прежней.

    `ltm=True` — приток нужен за двенадцать месяцев, к LTM-потоку. Для
    промежуточного отчёта он тогда собирается из трёх отчётов, см.
    `_ltm_banking_flow`. Без флага — за период самого отчёта, как строка
    таблицы по годам.
    """
    # Биржа — тот же случай, что гибрид: в операционный поток попадает движение
    # средств участников торгов и депонентов. Это чужие деньги, их нельзя
    # раздать акционерам и ими нельзя погасить долг.
    if getattr(company, "company_type", None) not in (
        CompanyType.HYBRID.value,
        CompanyType.EXCHANGE.value,
    ):
        return None, None

    if (
        ltm
        and balance_report.period_type != PeriodType.ANNUAL
        and not _covers_full_year(balance_report)
    ):
        return _ltm_banking_flow(db, balance_report)

    previous = _previous_comparable_report(db, balance_report)
    banking_flow, basis = compute_banking_flow(balance_report, previous)
    if banking_flow is None:
        return None, None

    rate = _to_float(balance_report.exchange_rate)
    return _convert(banking_flow, balance_report.currency, rate), basis


def calculate_current_multipliers(
    db: Session,
    company_id: int,
    price_override: Optional[float] = None,
) -> Optional[Dict]:
    """
    Рассчитывает актуальные мультипликаторы для компании.

    Args:
        db: Сессия БД
        company_id: ID компании
        price_override: Если передан — использует эту цену вместо company.current_price

    Returns:
        Словарь с мультипликаторами или None если данных недостаточно
    """
    company: Optional[Company] = db.get(Company, company_id)
    if company is None:
        return None

    reports = _company_reports(db, company_id)
    ltm = get_ltm_data(db, company_id, reports=reports)
    if ltm is None:
        logger.warning("Нет отчётов для компании id=%d", company_id)
        return None

    balance_report: FinancialReport = ltm["balance_report"]

    # Определяем цену
    price = price_override
    if price is None:
        price = _to_float(company.current_price)
    if price is None:
        logger.warning("Нет текущей цены для компании id=%d (%s)", company_id, company.ticker)

    # Банковский поток считается ДО мультипликаторов: от него зависит, по
    # какому свободному потоку строить P/FCF, ND/FCF и FCF/NI у гибрида.
    banking_flow, banking_flow_basis = _hybrid_banking_flow(db, company, balance_report, ltm=True)

    # Кол-во акций для market cap — приоритет: в обращении → средневзв. → размещённые.
    # Если после отчёта выпуск изменился (допэмиссия, конвертация префов),
    # капитализация «сегодня» считается по сегодняшнему числу акций — см.
    # share_splits.today_share_count. Привилегированные бумаги не трогаем:
    # их ISSUESIZE — только префы, а капитализация считается по всем акциям.
    today_shares = None
    if not getattr(company, "is_preferred_share", False):
        splits_all = company_splits(db, company)
        seen = [
            float(r.shares_issued or r.shares_outstanding) * shares_factor(splits_all, r.report_date)
            for r in reports
            if (r.shares_issued or r.shares_outstanding) and r.id != balance_report.id
        ]
        today_shares = today_share_count(
            balance_report, company.issue_size,
            shares_factor(splits_all, balance_report.report_date),
            max_seen=max(seen) if seen else None,
        )
    mults = calculate_multipliers(
        report=balance_report,
        override_shares=int(round(today_shares[0])) if today_shares else None,
        banking_flow=banking_flow,
        # Снимок «на сегодня» сравнивается со ставкой того же года, что и
        # баланс: ROE посчитан на его капитал.
        key_rate=_key_rate_for_year(db, balance_report.fiscal_year),
        override_price=price,
        ltm_net_income=_ltm_back_to_report_currency(
            ltm["ltm_net_income"], balance_report
        ),
        ltm_revenue=_ltm_back_to_report_currency(
            ltm["ltm_revenue"], balance_report
        ),
        ltm_dividends_per_share=_ltm_back_to_report_currency(
            ltm["ltm_dividends_per_share"], balance_report
        ),
        ltm_special_dividends_per_share=_ltm_back_to_report_currency(
            ltm.get("ltm_special_dividends_per_share"), balance_report
        ),
        ltm_operating_cash_flow=_ltm_back_to_report_currency(
            ltm.get("ltm_operating_cash_flow"), balance_report
        ),
        ltm_capex=_ltm_back_to_report_currency(
            ltm.get("ltm_capex"), balance_report
        ),
        ltm_lease_principal=_ltm_back_to_report_currency(
            ltm.get("ltm_lease_principal"), balance_report
        ),
        ltm_lease_interest=_ltm_back_to_report_currency(
            ltm.get("ltm_lease_interest"), balance_report
        ),
        ltm_interest_paid=_ltm_back_to_report_currency(
            ltm.get("ltm_interest_paid"), balance_report
        ),
        ltm_debt_principal=_ltm_back_to_report_currency(
            ltm.get("ltm_debt_principal"), balance_report
        ),
        ltm_interest_received=_ltm_back_to_report_currency(
            ltm.get("ltm_interest_received"), balance_report
        ),
        company_type=getattr(company, "company_type", None),
        ltm_operating_expenses=_ltm_back_to_report_currency(
            ltm.get("ltm_operating_expenses"), balance_report
        ),
    )

    rate = _to_float(balance_report.exchange_rate)

    def crub(v):
        return _convert(v, balance_report.currency, rate)

    cap_basis = resolve_shares_cap_basis(balance_report, mults.get("shares_used"))
    if today_shares:
        cap_basis = {**cap_basis, "shares_cap_explanation": (
            f"Использовано {int(round(today_shares[0])):,} акций: {today_shares[1]}.".replace(",", "\u202f"))}

    return {
        **mults,
        "banking_flow": banking_flow,
        "banking_flow_basis": banking_flow_basis,
        "ltm_net_income": ltm["ltm_net_income"],
        "ltm_revenue": ltm["ltm_revenue"],
        "ltm_dividends_per_share": ltm["ltm_dividends_per_share"],
        "ltm_special_dividends_per_share": ltm.get("ltm_special_dividends_per_share"),
        "ltm_operating_cash_flow": ltm.get("ltm_operating_cash_flow"),
        "ltm_capex": ltm.get("ltm_capex"),
        "ltm_source": ltm["source"],
        # Привычка платить: отличает «не платит» от «в окно не попало».
        **dividend_trend(db, company_id),
        "balance_report_id": balance_report.id,
        "balance_report_date": balance_report.report_date.isoformat(),
        "current_price": price,
        "company_id": company_id,
        "date": date.today().isoformat(),
        "equity": crub(balance_report.equity),
        "total_assets": crub(balance_report.total_assets),
        "sector_profile": profile_to_dict(
            resolve_profile(
                company.sector,
                getattr(balance_report, "report_type", "general"),
                getattr(company, "sector_profile_key", None),
            )
        ),
        "shares_issued": balance_report.shares_issued,
        "shares_outstanding_circulation": compute_circulation_shares(
            balance_report.shares_outstanding,
            balance_report.shares_issued,
            balance_report.treasury_shares,
        ),
        "shares_cap_explanation": cap_basis["shares_cap_explanation"],
    }


def _ltm_back_to_report_currency(
    rub_value: Optional[float],
    report: FinancialReport,
) -> Optional[float]:
    """
    LTM значения уже в рублях. Функция calc_multipliers будет повторно
    конвертировать через exchange_rate отчёта, поэтому нужно «откатить» обратно
    в валюту отчёта, чтобы итог снова вышел в рублях правильно.

    Если валюта отчёта RUB — просто возвращаем значение (конвертация = x1).
    Если USD с курсом — делим на курс.
    """
    if rub_value is None:
        return None
    if report.currency == "RUB" or not report.exchange_rate:
        return rub_value
    rate = float(report.exchange_rate)
    if rate == 0:
        return rub_value
    return round(rub_value / rate, 4)


# Потоки, которые банковские показатели делят на баланс.
_BANK_METRIC_FLOWS = (
    ("net_income", "ltm_net_income"),
    ("net_interest_income", "ltm_net_interest_income"),
    ("provisions", "ltm_provisions"),
    ("interest_expense", "ltm_interest_expense"),
    ("revenue", "ltm_revenue"),
    ("fee_commission_income", "ltm_fee_commission_income"),
    ("operating_expenses", "ltm_operating_expenses"),
)


def compute_ltm_bank_metrics(db: Session, company_id: int) -> Optional[Dict]:
    """Показатели финансового бизнеса по скользящим двенадцати месяцам.

    Работает для двух типов компаний, и набор показателей у них разный:

    * **Кредитор** (`lender`) — весь набор: ROA, маржа, стоимость риска,
      фондирование, достаточность капитала. Отчётность банка целиком описывает
      финансовый бизнес, поэтому групповые показатели к нему и относятся.
    * **Гибрид** (`hybrid`) — только то, что относится к финсегменту:
      качество портфеля, стоимость риска, кредиты к депозитам, доли розницы.
      ROA, маржа и фондирование остаются пустыми намеренно: их знаменатели
      групповые, и «прибыль всего Яндекса ÷ активы всего Яндекса» ничего не
      говорит о его банке. Достаточность капитала гибрид не раскрывает вовсе —
      её показывает только сам банк в отчётности перед ЦБ.

    Отличие от `bank_metrics` в схеме отчёта — в числителе. Там показатели
    описывают один отчёт, и у полугодового приходится домножать поток на два,
    допуская, что второе полугодие будет как первое. Здесь берутся фактические
    двенадцать месяцев из формулы LTM, и допущения не нужно: ROA и стоимость
    риска считаются от того же периода, что P/E и ROE рядом в карточке.

    Знаменатели — балансовые, с самого свежего отчёта: портфель и депозиты
    берутся на отчётную дату, а не усредняются.

    Возвращает None, если у компании нет финансового бизнеса или отчётов нет.
    """
    company = db.query(Company).filter(Company.id == company_id).first()
    if company is None:
        return None

    company_type = (getattr(company, "company_type", None) or "").strip().lower()
    is_exchange = company_type == CompanyType.EXCHANGE.value
    is_hybrid = company_type in (CompanyType.HYBRID.value, CompanyType.EXCHANGE.value)

    ltm = get_ltm_data(db, company_id)
    if ltm is None:
        return None

    balance_report: FinancialReport = ltm["balance_report"]
    is_lender = getattr(balance_report, "report_type", "general") == "bank"
    if not is_lender and not is_hybrid:
        return None

    flows = {
        attr: _ltm_back_to_report_currency(ltm.get(key), balance_report)
        for attr, key in _BANK_METRIC_FLOWS
    }

    metrics = compute_bank_metrics(
        balance_report,
        key_rate=_key_rate_for_year(db, balance_report.fiscal_year),
        ltm_flows=flows,
    )
    values = metrics.as_dict()

    if is_hybrid:
        # Групповые знаменатели к финсегменту не относятся — см. docstring.
        for name in _GROUP_LEVEL_METRICS:
            values[name] = None
    if is_exchange:
        # У биржи нет кредитного портфеля: показатели риска к ней неприменимы,
        # и пустые карточки читались бы как «данные не заполнены».
        for name in _CREDIT_METRICS:
            values[name] = None
    else:
        # Комиссии и клиентские остатки у банка описывают не то же самое:
        # у него доход от кредитования, а не от инфраструктуры.
        for name in _EXCHANGE_METRICS:
            values[name] = None

    statuses = evaluate_all(metrics)
    for name in values:
        if values.get(name) is None and name in statuses:
            statuses[name] = "n/a"
    hints = {
        name: hint
        for name in statuses
        if (hint := bank_metric_hint(name)) is not None
    }

    payload = {
        **values,
        "segment": "exchange" if is_exchange else "hybrid" if is_hybrid else "lender",
        "flow_basis": _flow_basis(metrics.flow_basis, ltm.get("source"), balance_report),
        "statuses": statuses,
        "hints": hints,
    }
    if is_hybrid:
        payload.update(_core_flow_summary(db, company, balance_report, ltm))
    return payload


# Показатели, знаменатель которых — весь баланс или весь отчёт о прибыли.
# Для банка это и есть финансовый бизнес, для гибрида — вся компания вместе с
# такси, доставкой и рекламой, поэтому финсегменту они не принадлежат.
# Показатели, которых у биржи нет: кредитного портфеля она не ведёт.
_CREDIT_METRICS = (
    "cost_of_risk",
    "npl_ratio",
    "npl_coverage",
    "npl_basis",
    "loans_to_deposits",
    "retail_loans_share",
    "retail_deposits_share",
    "gross_loans",
    "net_loans",
)

# Биржевые показатели: у банка и гибрида смысла не имеют.
_EXCHANGE_METRICS = ("fee_share", "opex_to_fees", "client_funds", "client_funds_to_equity")

_GROUP_LEVEL_METRICS = (
    "roa",
    "net_interest_margin",
    "cost_of_funding",
    "funding_spread",
    "capital_adequacy_ratio",
    "capital_adequacy_core",
    "capital_to_rwa",
    # Ключевая ставка — контекст для стоимости фондирования; без неё в шапке
    # это просто число, не относящееся к сегменту.
    "key_rate",
)


def _core_flow_summary(
    db: Session,
    company: Company,
    balance_report: FinancialReport,
    ltm: Dict,
) -> Dict[str, Optional[float]]:
    """Свободный поток ядра для панели финсегмента.

    Ровно те же три числа, что раньше жили в карточке мультипликаторов:
    поток по отчёту, приток от роста банковского баланса и разница между
    ними. Место у них здесь — рядом с портфелем и депозитами, из движения
    которых этот приток и складывается.
    """
    banking_flow, basis = _hybrid_banking_flow(db, company, balance_report, ltm=True)

    rate = _to_float(balance_report.exchange_rate)
    ocf = ltm.get("ltm_operating_cash_flow")
    capex = ltm.get("ltm_capex")
    lease = ltm.get("ltm_lease_principal")
    if ocf is None:
        ocf = _convert(balance_report.operating_cash_flow, balance_report.currency, rate)
    if capex is None:
        capex = _convert(balance_report.capex, balance_report.currency, rate)
    if lease is None:
        lease = _convert(balance_report.lease_principal, balance_report.currency, rate)

    reported_fcf = compute_fcf(ocf, capex, lease) if ocf is not None and capex is not None else None

    return {
        "reported_fcf": reported_fcf,
        "banking_flow": banking_flow,
        "banking_flow_basis": basis,
        "core_fcf": compute_core_fcf(reported_fcf, banking_flow),
    }


def _flow_basis(
    computed: Optional[str],
    ltm_source: Optional[str],
    balance_report: FinancialReport,
) -> Optional[str]:
    """Уточняет, чем на самом деле оказались потоки.

    `get_ltm_data` при нехватке прошлогоднего промежуточного отчёта отдаёт не
    скользящий год, а последний полный — те же двенадцать месяцев, но
    закончившиеся раньше отчётной даты. Числа настоящие, поэтому берём их (так
    же считаются P/E и ROE рядом), но называть это скользящим годом нельзя:
    прибыль за 2025 год, делённая на баланс середины 2026, занижает отдачу.
    """
    if computed != "ltm":
        return computed
    if is_full_year(balance_report):
        return "reported"
    if ltm_source == "annual":
        return "prior_full_year"
    return "ltm"


def _key_rate_for_year(db: Session, year: int) -> Optional[float]:
    """Средняя ключевая ставка ЦБ за год из справочника."""
    from app.models.key_rate import KeyRate

    row = db.query(KeyRate).filter(KeyRate.year == year).first()
    return float(row.avg_rate) if row else None


# ---------------------------------------------------------------------------
# Раскладка расчёта по колонкам Multiplier
# ---------------------------------------------------------------------------

# Метрики, которые ложатся в кэш под тем же именем, что и в расчёте.
_METRIC_FIELDS: Tuple[str, ...] = (
    "price_used",
    "shares_used",
    "market_cap",
    "pe_ratio",
    "pb_ratio",
    "pb_tangible",
    "eps",
    "key_rate",
    "roe_spread",
    "goodwill",
    "goodwill_to_assets",
    "intangible_assets",
    "intangibles_to_equity",
    "roe",
    "debt_to_equity",
    "current_ratio",
    "dividend_yield",
    "dividend_yield_regular",
    "cost_to_income",
    "ltm_fcf",
    "ltm_core_fcf",
    "ltm_operating_cash_flow",
    "ltm_capex",
    "price_to_fcf",
    "fcf_to_net_income",
    "net_debt",
    "net_debt_to_fcf",
)

# Поток для снимка «на сегодня» приходит из LTM-агрегации. В записи на дату
# отчёта те же колонки заполняются значениями самого отчёта (_report_flow_rub).
_LTM_FLOW_SNAPSHOT_FIELDS: Tuple[str, ...] = (
    "ltm_net_income",
    "ltm_revenue",
    "ltm_dividends_per_share",
    "ltm_special_dividends_per_share",
)

_BALANCE_FIELDS: Tuple[str, ...] = (
    "equity",
    "total_assets",
    "total_liabilities",
    "current_assets",
    "current_liabilities",
)


def _apply(row: Multiplier, values: Dict[str, Optional[float]]) -> None:
    """Проставляет колонки кэша по словарю.

    Раньше это были два списка присвоений по двадцать строк, скопированных
    друг у друга — и уже разошедшихся. Теперь список полей один, и добавление
    метрики Грэма правится в одном месте. Заодно уходит `# type: ignore` с
    каждой строки: у моделей SQLAlchemy аннотация `Mapped[Optional[float]]`
    не совпадает с типом присваиваемого значения, и pyright ругался на всё.
    """
    for field, value in values.items():
        setattr(row, field, value)


def _picked(mults: Dict, fields: Tuple[str, ...]) -> Dict[str, Optional[float]]:
    """Выбирает из расчёта только перечисленные поля."""
    return {field: mults.get(field) for field in fields}


def _balance_rub(report: FinancialReport) -> Dict[str, Optional[float]]:
    """Балансовые показатели отчёта, приведённые к рублям."""
    rate = _to_float(report.exchange_rate)
    return {
        field: _convert(getattr(report, field), report.currency, rate)
        for field in _BALANCE_FIELDS
    }


def _report_flow_rub(report: FinancialReport, mults: Dict) -> Dict[str, Optional[float]]:
    """Поток за период самого отчёта (в рублях) — для записи на дату отчёта.

    У годового отчёта LTM совпадает с самим годом, поэтому `ltm_*`-колонки
    заполняются значениями отчёта, а не агрегацией. Разовые дивиденды —
    исключение: их отделяет от регулярных сам расчёт.
    """
    rate = _to_float(report.exchange_rate)

    def crub(value):
        return _convert(value, report.currency, rate)

    ocf_rub = crub(report.operating_cash_flow)
    capex_rub = crub(report.capex)
    calculated_capex = mults.get("ltm_capex")

    return {
        "ltm_net_income": crub(report.net_income),
        "ltm_revenue": crub(report.revenue),
        "ltm_dividends_per_share": crub(report.dividends_per_share),
        "ltm_special_dividends_per_share": mults.get("ltm_special_dividends_per_share"),
        "ltm_operating_cash_flow": ocf_rub,
        "ltm_capex": calculated_capex if calculated_capex is not None else capex_rub,
        "ltm_fcf": compute_fcf(
            ocf_rub,
            capex_rub,
            crub(report.lease_principal),
            crub(report.lease_interest),
            crub(report.interest_paid),
            crub(report.debt_principal),
        ),
    }


# ---------------------------------------------------------------------------
# Cache (upsert) multiplier record
# ---------------------------------------------------------------------------

def save_current_multiplier(
    db: Session,
    company_id: int,
    mults: Dict,
    *,
    commit: bool = True,
) -> Multiplier:
    """
    Создаёт или обновляет запись актуальных мультипликаторов (type="current") на сегодня.
    """
    today = date.today()
    existing: Optional[Multiplier] = (
        db.query(Multiplier)
        .filter(
            Multiplier.company_id == company_id,
            Multiplier.date == today,
            Multiplier.type == "current",
        )
        .first()
    )

    if existing is None:
        existing = Multiplier(company_id=company_id, date=today, type="current")
        db.add(existing)

    balance_report_id = mults.get("balance_report_id")
    _apply(existing, {"report_id": balance_report_id})
    _apply(existing, _picked(mults, _METRIC_FIELDS + _LTM_FLOW_SNAPSHOT_FIELDS))

    # Балансовые данные — из отчёта, на который опирается снимок (в рублях).
    if balance_report_id:
        report = db.query(FinancialReport).filter(FinancialReport.id == balance_report_id).first()
        if report:
            _apply(existing, _balance_rub(report))

    if commit:
        db.commit()
    else:
        db.flush()
    db.refresh(existing)
    return existing


def _delete_stale_report_based(
    db: Session,
    report_id: int,
    keep_date: Optional[date] = None,
    keep_id: Optional[int] = None,
) -> int:
    """
    Удаляет «протухшие» report_based-мультипликаторы, ссылающиеся на данный
    `report_id`, кроме тех, чья `date` совпадает с `keep_date` (или id совпадает
    с `keep_id`). Возвращает число удалённых строк.

    Применяется:
    * при UPDATE отчёта с изменением `report_date` — чтобы старая запись не
      висела с устаревшими shares/market_cap;
    * при DELETE отчёта — чтобы мультипликаторы не оставались «осиротевшими»
      с `report_id=NULL` (ON DELETE SET NULL без этой логики оставлял мусор).
    """
    q = db.query(Multiplier).filter(
        Multiplier.report_id == report_id,
        Multiplier.type == "report_based",
    )
    if keep_id is not None:
        q = q.filter(Multiplier.id != keep_id)
    if keep_date is not None:
        q = q.filter(Multiplier.date != keep_date)

    stale: List[Multiplier] = q.all()
    for row in stale:
        db.delete(row)
    if stale:
        logger.info(
            "Удалены %d устаревших report_based мультипликаторов для report_id=%d",
            len(stale),
            report_id,
        )
    return len(stale)


def delete_multipliers_for_report(db: Session, report_id: int) -> int:
    """
    Удаляет ВСЕ report_based мультипликаторы, привязанные к отчёту (любые даты).
    Вызывается перед удалением самого отчёта (`delete_report`), чтобы
    не оставлять «осиротевших» записей с `report_id=NULL`.

    `type='current'` записи не трогаем — они относятся к «сегодня» и
    после удаления отчёта будут пересчитаны на следующем запросе
    актуальных мультипликаторов (см. refresh endpoint).
    """
    rows = (
        db.query(Multiplier)
        .filter(
            Multiplier.report_id == report_id,
            Multiplier.type == "report_based",
        )
        .all()
    )
    for r in rows:
        db.delete(r)
    if rows:
        logger.info(
            "Удалены %d report_based мультипликаторов перед удалением отчёта id=%d",
            len(rows),
            report_id,
        )
    return len(rows)


def save_report_based_multiplier(
    db: Session,
    report: FinancialReport,
    *,
    commit: bool = True,
) -> Optional[Multiplier]:
    """
    Вычисляет и сохраняет мультипликаторы на дату отчёта (type="report_based").
    Использует price_per_share из самого отчёта.
    Вызывается при создании/обновлении отчёта.

    Ключ идемпотентности — `report_id` (один отчёт = одна report_based-запись).
    Раньше ключом была пара (company_id, date), но при UPDATE отчёта с
    изменением report_date это приводило к «сиротам»: старая запись оставалась
    привязанной к тому же report_id, но с устаревшей датой и устаревшими
    shares_used/market_cap. В «Истории мультипликаторов» появлялись дубли.
    Теперь мы чистим все прошлые report_based-записи этого report_id и
    пересоздаём/обновляем одну запись на актуальную report_date.

    Промежуточные отчёты (полугодовые/квартальные) в историю не попадают —
    для них кэш report_based не создаётся (см. LTM в calculate_current_multipliers).
    """
    if report.period_type != PeriodType.ANNUAL:
        delete_multipliers_for_report(db, report.id)
        if commit:
            db.commit()
        else:
            db.flush()
        return None

    # Без цены год всё равно нужен в истории. До выхода на биржу цены не
    # существует, но выручка, прибыль, капитал и поток существуют — и именно
    # по ним видно, чем компания была до IPO. Подставлять вместо цены цену
    # размещения (так делают некоторые скринеры) нельзя: получится P/E, где
    # числитель из 2024 года, а знаменатель из 2021-го.
    #
    # Пропускаем только пустые черновики: если нет ни одной итоговой величины,
    # строка не несёт ничего, кроме года.
    has_content = any(
        getattr(report, field, None) is not None
        for field in ("revenue", "net_income", "equity", "total_assets")
    )
    if not has_content:
        # Мы не можем посчитать мультипликаторы — но «протухшие» записи
        # от предыдущих версий отчёта всё равно нужно вычистить.
        _delete_stale_report_based(db, report.id, keep_date=None)
        if commit:
            db.commit()
        else:
            db.flush()
        return None

    # Поток ядра считается и для строк по годам, иначе колонка FCF в таблице
    # показывала бы сырой поток рядом с отношениями, посчитанными от ядра.
    # Приток берётся из ОДДС самого отчёта — за тот же период, что и поток.
    company = db.query(Company).filter(Company.id == report.company_id).first()
    banking_flow, _basis = (
        _hybrid_banking_flow(db, company, report) if company else (None, None)
    )

    price_rub, shares = _aligned_price_and_shares(db, company, report)
    mults = calculate_multipliers(
        report,
        override_price=price_rub,
        override_shares=shares,
        banking_flow=banking_flow,
        key_rate=_key_rate_for_year(db, report.fiscal_year),
        company_type=getattr(company, "company_type", None) if company else None,
    )

    # 1) Основная запись: ищем ранее созданную для ЭТОГО report_id.
    existing: Optional[Multiplier] = (
        db.query(Multiplier)
        .filter(
            Multiplier.report_id == report.id,
            Multiplier.type == "report_based",
        )
        .order_by(Multiplier.updated_at.desc().nullslast(), Multiplier.id.desc())
        .first()
    )

    if existing is None:
        # Fallback: вдруг существующая запись имеет report_id=NULL (осталась
        # после старого ON DELETE SET NULL) — найдём её по дате.
        existing = (
            db.query(Multiplier)
            .filter(
                Multiplier.company_id == report.company_id,
                Multiplier.date == report.report_date,
                Multiplier.type == "report_based",
            )
            .first()
        )

    if existing is None:
        existing = Multiplier(
            company_id=report.company_id,
            date=report.report_date,
            type="report_based",
        )
        db.add(existing)
        # Нам нужен existing.id ниже (чтобы не удалить самих себя), поэтому
        # прогоняем flush — ID выдаётся сиквенсом и становится доступным.
        db.flush()
    else:
        # Сдвигаем дату на актуальную report_date (могла измениться при UPDATE).
        existing.date = report.report_date  # type: ignore
        # Гарантируем, что report_id проставлен (мог быть NULL после старой
        # логики ON DELETE SET NULL).
        existing.report_id = report.id  # type: ignore

    # 2) Чистим все прочие «протухшие» report_based для того же report_id —
    # это как раз источник дублей в UI (несколько записей на один отчёт).
    _delete_stale_report_based(
        db,
        report_id=report.id,
        keep_date=report.report_date,
        keep_id=existing.id,
    )

    _apply(existing, {"report_id": report.id})
    _apply(existing, _picked(mults, _METRIC_FIELDS))
    # Поток и баланс — из самого отчёта: для годового отчёта LTM = этот год.
    _apply(existing, _report_flow_rub(report, mults))
    _apply(existing, _balance_rub(report))

    if commit:
        db.commit()
    else:
        db.flush()
    db.refresh(existing)
    return existing


def backfill_report_based_multipliers(
    db: Session,
    company_id: int,
) -> dict[str, int]:
    """
    Пересчитывает report_based-мультипликаторы для **годовых** отчётов компании.
    Промежуточные отчёты пропускаются; их кэш report_based удаляется.

    Нужно после массового импорта или прямой SQL-вставки отчётов, когда
    create_report / update_report не вызывались и кэш истории пуст.
    """
    reports = (
        db.query(FinancialReport)
        .filter(FinancialReport.company_id == company_id)
        .order_by(FinancialReport.report_date.asc())
        .all()
    )
    saved = 0
    skipped = 0
    for report in reports:
        if report.period_type != PeriodType.ANNUAL:
            delete_multipliers_for_report(db, report.id)
            skipped += 1
            continue
        result = save_report_based_multiplier(db, report)
        if result is not None:
            saved += 1
        else:
            skipped += 1
    db.commit()
    return {
        "total_reports": len(reports),
        "saved": saved,
        "skipped": skipped,
    }


def get_multipliers_history(
    db: Session,
    company_id: int,
    mult_type: Optional[str] = None,
    limit: int = 365,
) -> List[Multiplier]:
    """
    Возвращает историю мультипликаторов компании (для построения графиков).

    Args:
        company_id: ID компании
        mult_type: Фильтр по типу ("report_based" | "current" | "daily")
        limit: Максимальное количество записей

    Для type=report_based в историю попадают только годовые отчёты —
    промежуточные (полугодовые/квартальные) используются лишь для расчёта
    актуального LTM, но не как отдельные строки таблицы.
    """
    q = (
        db.query(Multiplier)
        .options(joinedload(Multiplier.report))
        .filter(Multiplier.company_id == company_id)
    )
    if mult_type:
        q = q.filter(Multiplier.type == mult_type)
    if mult_type == "report_based":
        q = q.join(
            FinancialReport,
            Multiplier.report_id == FinancialReport.id,
        ).filter(FinancialReport.period_type == PeriodType.ANNUAL)
    return q.order_by(Multiplier.date.desc()).limit(limit).all()


def get_latest_multiplier(
    db: Session,
    company_id: int,
    mult_type: str = "current",
) -> Optional[Multiplier]:
    """Возвращает последнюю запись мультипликаторов заданного типа."""
    return (
        db.query(Multiplier)
        .filter(Multiplier.company_id == company_id, Multiplier.type == mult_type)
        .order_by(Multiplier.date.desc())
        .first()
    )
