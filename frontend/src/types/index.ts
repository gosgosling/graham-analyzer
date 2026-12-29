export interface Bond {
    figi: string;
    ticker: string;
    name: string;
    isin: string;
    currency: string;
    sector: string;
    country_of_risk: string;
    country_of_risk_name: string;
    exchange: string;
    maturity_date: string | null;
    placement_date: string | null;
    nominal: number | null;
    coupon_quantity_per_year: number | null;
    floating_coupon_flag: boolean;
    perpetual_flag: boolean;
    amortization_flag: boolean;
    issue_size: number | null;
    lot: number;
}

export interface Security {
    secid: string;
    boardid: string;
    shortname: string;
    prevprice: number | null;
    lotsize: number;
    facevalue: number;
    status: string;
    boardname: string;
    decimals: number;
    secname: string;
    remarks: string | null;
    marketcode: string;
    instrid: string;    
    sectorid: string | null;
    minstep: number;
    prevwaprice: number | null;
    faceunit: string;
    prevdate: string | null; 
    issuesize: number;
    isin: string;
    latname: string;
    regnumber: string | null;
    prevlegalcloseprice: number | null;
    currencyid: string;
    sectype: string;
    listlevel: number;
    settledate: string | null;  
}

export interface Multipliers {
    company_id: number;
    pe_ratio: number;
    pb_ratio: number;
    debt_to_equity: number;
    roe: number;
    dividend_yield: number;
    date: string;
}

/** Ключи метрик, для которых отраслевой профиль задаёт пороги */
export type SectorMetricKey = 'pe' | 'pb' | 'de' | 'cr' | 'roe' | 'dy' | 'cir';

/**
 * Пороги одной метрики.
 * higher_is_better=false: value ≤ good → «хорошо», ≤ warn → «внимание».
 * higher_is_better=true:  value ≥ good → «хорошо», ≥ warn → «внимание».
 */
export interface SectorProfileBand {
    good: number | null;
    warn: number | null;
    higher_is_better: boolean;
    hint: string;
    applicable: boolean;
    note?: string | null;
    tooltip_lines: string[];
}

/** Отраслевой профиль порогов — приходит с бэкенда вместе с мультипликаторами */
export interface SectorProfile {
    key: string;
    label: string;
    summary: string;
    book_value_reliable: boolean;
    lease_heavy: boolean;
    /** Пороги по метрикам. `cir` присутствует только у банковского профиля. */
    bands: Partial<Record<SectorMetricKey, SectorProfileBand>>;
}

/** Профиль в списке выбора (GET /companies/sector-profiles) */
export interface SectorProfileOption {
    key: string;
    label: string;
    summary: string;
}

/** Кэшированная запись мультипликаторов из таблицы multipliers */
export interface MultiplierRecord {
    id: number;
    company_id: number;
    report_id: number | null;
    date: string;           // YYYY-MM-DD
    type: 'report_based' | 'current' | 'daily';

    // Рыночные данные
    price_used: number | null;
    shares_used: number | null;
    /** Прибыль на акцию, ₽ — от тех же акций, что и капитализация */
    eps: number | null;
    /** Средняя ключевая ставка ЦБ за год отчёта, % */
    key_rate: number | null;
    /** ROE − ключевая ставка, п.п.: отдача сверх безрисковой */
    roe_spread: number | null;
    shares_cap_explanation?: string | null;
    market_cap: number | null;

    // LTM P&L
    ltm_net_income: number | null;
    ltm_revenue: number | null;
    ltm_dividends_per_share: number | null;
    /** Разовая часть LTM-дивидендов, ₽/акцию (входит в ltm_dividends_per_share) */
    ltm_special_dividends_per_share?: number | null;

    // Балансовые (в рублях)
    equity: number | null;
    /** Итого активы, млн ₽ — знаменатель оборачиваемости в разложении ROE */
    total_assets?: number | null;
    total_liabilities: number | null;
    current_assets: number | null;
    current_liabilities: number | null;

    // Мультипликаторы
    pe_ratio: number | null;
    pb_ratio: number | null;
    /** P/B по материальному капиталу — из капитала вычтен гудвил */
    pb_tangible?: number | null;
    /** Доля гудвила в активах, % */
    goodwill_to_assets?: number | null;
    /** Прочие НМА, млн — без гудвила */
    intangible_assets?: number | null;
    /** Доля всего нематериального (гудвил + НМА) в капитале, % */
    intangibles_to_equity?: number | null;
    roe: number | null;
    debt_to_equity: number | null;
    current_ratio: number | null;
    dividend_yield: number | null;
    /** Дивидендная доходность без разовых выплат */
    dividend_yield_regular?: number | null;
    /** Cost-to-Income ratio (%), только для банков */
    cost_to_income: number | null;
    /** Гибрид: приток от роста банковского баланса, млн ₽ (депозиты − кредиты). */
    banking_flow?: number | null;
    /** Гибрид: свободный поток ядра — без движения клиентских денег, млн ₽. */
    ltm_core_fcf?: number | null;
    /** По какому потоку посчитаны P/FCF, ND/FCF, FCF/NI */
    fcf_basis?: 'core' | 'reported' | null;
    /** Откуда взят приток: 'cash_flow' — строки ОДДС, 'balance_delta' — приросты остатков. */
    banking_flow_basis?: 'cash_flow' | 'balance_delta' | null;

    // Денежные потоки LTM (NULL для банков)
    ltm_fcf: number | null;
    ltm_operating_cash_flow: number | null;
    /** LTM CAPEX, млн ₽ (положительное число) */
    ltm_capex: number | null;
    /** P/FCF = Market Cap / LTM FCF, NULL для банков и FCF ≤ 0 */
    price_to_fcf: number | null;
    /** FCF/NI = LTM FCF / LTM Net Income (безразмерное соотношение, напр. 0.85 или 1.25) */
    fcf_to_net_income: number | null;
    /** Чистый долг, млн ₽ */
    net_debt: number | null;
    /** Net Debt / LTM FCF (non-bank, FCF > 0) */
    net_debt_to_fcf: number | null;

    created_at?: string;
    updated_at?: string | null;

    /** Дата публикации отчёта (из financial_reports.filing_date) */
    filing_date?: string | null;
    /** Цена на дату публикации, в рублях (из price_at_filing) */
    price_at_filing_rub?: number | null;
    /**
     * Финансовый год отчёта. У компаний со сдвинутым финансовым годом не
     * совпадает с годом даты: у Диасофта период 31.03.2025-31.03.2026 — это
     * отчёт за 2025 год при дате мультипликатора 2026-03-31.
     */
    fiscal_year?: number | null;
    /**
     * Во сколько раз сегодняшний выпуск больше выпуска на дату строки.
     * Отличает дробление от допэмиссии: число акций хранится «как было тогда».
     */
    shares_split_factor?: number | null;
}

/** Актуальные мультипликаторы, вычисленные на лету */
export interface CurrentMultipliers {
    company_id: number;
    date: string;
    current_price: number | null;
    balance_report_id: number | null;
    balance_report_date: string | null;
    ltm_source: string | null;
    /** Привычка платить дивиденды: годовых отчётов за последние 7 лет */
    dividend_years_total?: number | null;
    /** Из них с выплатой */
    dividend_years_paid?: number | null;
    /** Лет прошло с последней выплаты: три и больше — компания перестала платить */
    dividend_years_since_last?: number | null;
    /** Регулярный плательщик: платил не меньше 70% лет */
    dividend_is_regular?: boolean | null;
    dividend_last_per_share?: number | null;
    dividend_last_year?: number | null;

    ltm_net_income: number | null;
    ltm_revenue: number | null;
    ltm_dividends_per_share: number | null;
    /** Разовая часть LTM-дивидендов, ₽/акцию (входит в ltm_dividends_per_share) */
    ltm_special_dividends_per_share?: number | null;

    price_used: number | null;
    shares_used: number | null;
    /** Финансовый год отчёта — для подписи строки со сдвинутым фин. годом */
    fiscal_year?: number | null;
    /** Масштаб выпуска к сегодняшнему: отличает дробление от допэмиссии */
    shares_split_factor?: number | null;
    /** Прибыль на акцию, ₽ — от тех же акций, что и капитализация */
    eps: number | null;
    /** Средняя ключевая ставка ЦБ за год отчёта, % */
    key_rate: number | null;
    /** ROE − ключевая ставка, п.п.: отдача сверх безрисковой */
    roe_spread: number | null;
    /** Размещённое (общее) количество из балансового отчёта */
    shares_issued: number | null;
    /** Акции в обращении (явные или issued − treasury) */
    shares_outstanding_circulation: number | null;
    shares_cap_explanation?: string | null;
    market_cap: number | null;
    /** Собственный капитал, млн ₽ (из балансового отчёта) */
    equity: number | null;
    /** Итого активы, млн ₽ — для разложения ROE */
    total_assets?: number | null;
    /** Отраслевой профиль порогов, применённый бэкендом к этой компании */
    sector_profile?: SectorProfile | null;

    pe_ratio: number | null;
    pb_ratio: number | null;
    /** P/B по материальному капиталу — из капитала вычтен гудвил */
    pb_tangible?: number | null;
    /** Доля гудвила в активах, % */
    goodwill_to_assets?: number | null;
    /** Прочие НМА, млн — без гудвила */
    intangible_assets?: number | null;
    /** Доля всего нематериального (гудвил + НМА) в капитале, % */
    intangibles_to_equity?: number | null;
    roe: number | null;
    debt_to_equity: number | null;
    current_ratio: number | null;
    dividend_yield: number | null;
    /** Дивидендная доходность без разовых выплат */
    dividend_yield_regular?: number | null;
    cost_to_income: number | null;
    /** Гибрид: приток от роста банковского баланса, млн ₽ (депозиты − кредиты). */
    banking_flow?: number | null;
    /** Гибрид: свободный поток ядра — без движения клиентских денег, млн ₽. */
    ltm_core_fcf?: number | null;
    /** По какому потоку посчитаны P/FCF, ND/FCF, FCF/NI */
    fcf_basis?: 'core' | 'reported' | null;
    /** Откуда взят приток: 'cash_flow' — строки ОДДС, 'balance_delta' — приросты остатков. */
    banking_flow_basis?: 'cash_flow' | 'balance_delta' | null;

    // Денежные потоки LTM (NULL для банков)
    ltm_fcf: number | null;
    ltm_operating_cash_flow: number | null;
    /** LTM CAPEX, млн ₽ (положительное число) */
    ltm_capex: number | null;
    price_to_fcf: number | null;
    fcf_to_net_income: number | null;
    net_debt: number | null;
    net_debt_to_fcf: number | null;
}

/** GET /companies/sync/status */
export interface CompaniesSyncStatus {
    token_configured: boolean;
    companies_total: number;
    companies_with_brand_logo: number;
    companies_with_brand_color: number;
}

export interface CompaniesSyncStatistics {
    total: number;
    created: number;
    updated: number;
    errors: number;
}

/** POST /companies/sync */
export interface CompaniesSyncResponse {
    status: string;
    message: string;
    statistics: CompaniesSyncStatistics;
}

/** Метод анализа компании — не отрасль. */
export type CompanyType = 'industrial' | 'lender' | 'insurance' | 'holding' | 'hybrid' | 'exchange';

/** Доля холдинга в дочерней компании. */
export interface HoldingStake {
    id: number;
    name: string;
    share_pct: number;
    subsidiary_company_id?: number | null;
    /** Стоимость ВСЕЙ дочки, млн ₽ — для непубличных активов. */
    manual_valuation?: number | null;
    valuation_note?: string | null;
}

/** Доля с посчитанной стоимостью. */
export interface StakeValuation {
    stake_id: number;
    name: string;
    ticker?: string | null;
    subsidiary_company_id?: number | null;
    share_pct: number;
    company_value: number | null;
    stake_value: number | null;
    source: 'market' | 'manual' | 'unknown';
    missing?: string | null;
}

/** Оценка холдинга: сумма долей минус долг центра, и дисконт к ней. */
export interface HoldingNav {
    company_id: number;
    stakes: StakeValuation[];
    stakes_value: number | null;
    corporate_center_net_debt: number | null;
    nav: number | null;
    market_cap: number | null;
    discount_pct: number | null;
    valued_stakes: number;
    total_stakes: number;
}

export interface DividendCell {
    percent: number | null;
    note: string;
}

export interface InvestorNotices {
    dividend_cells?: Record<string, DividendCell>;
    messages: { kind: 'comment' | 'warning'; text: string; source: string | null }[];
    dividend_pause: string | null;
}

export interface Company {
    investor_notices?: InvestorNotices | null;
    id?: number;
    figi: string;
    ticker: string;
    name: string;
    isin?: string;
    sector?: string;
    /**
     * Профиль порогов, закреплённый аналитиком вручную. Пусто — профиль
     * определяется по сектору, который T-Invest отдаёт крупными группами.
     */
    sector_profile_key?: string | null;
    /**
     * Метод анализа: определяет набор метрик. Отдельно от сектора —
     * в `financial` попадают и банки, и холдинги, и страховщики.
     */
    company_type?: CompanyType;
    currency: string;
    lot: number;
    api_trade_available_flag: boolean;
    current_price?: number | null;
    price_updated_at?: string | null;
    /** URL логотипа с CDN Т-Банка (после синхронизации из T-Invest API) */
    brand_logo_url?: string | null;
    /** Основной цвет бренда (#RRGGBB) */
    brand_color?: string | null;
    /**
     * Тикер представляет привилегированные акции (TRNFP, BANEP, SBERP …).
     * Влияет на интерпретацию dividends_per_share как доходности префов
     * и на отображение/расчёт скорректированных метрик.
     */
    is_preferred_share?: boolean;
    /**
     * Прежние тикеры: [{ ticker: 'YNDX', until: '2024-07-07' }, …].
     * Мосбиржа хранит котировки под символом, действовавшим в тот день,
     * и связи со старым не даёт — без этой цепочки цена за период до
     * переименования не находится.
     */
    former_tickers?: { ticker: string; until: string }[] | null;
    /**
     * Дробления акций: [{ date: '2026-04-17', ratio: 10 }, …].
     * Цены и количество акций хранятся так, как было тогда; список нужен,
     * чтобы перевести сегодняшний выпуск Мосбиржи в тогдашний.
     */
    share_splits?: { date: string; ratio: number }[] | null;
    /** Описание деятельности компании */
    business_description?: string | null;
    /** Источник описания: manual — аналитик, llm — из отчёта */
    business_description_source?: 'manual' | 'llm' | null;
    business_description_updated_at?: string | null;
}

export interface FinancialReportCreate {
    company_id: number;
    
    // Атрибуты отчёта
    period_type: 'quarterly' | 'annual' | 'semi_annual';
    fiscal_year: number;
    fiscal_quarter?: number | null;  // 1-4 для квартальных, null для годовых
    accounting_standard: 'IFRS' | 'RAS' | 'US_GAAP' | 'UK_GAAP' | 'OTHER';
    consolidated: boolean;
    source: 'manual' | 'company_website' | 'api' | 'regulator' | 'other';
    
    // Даты
    report_date: string; // YYYY-MM-DD (дата окончания периода)
    /** Сравнительная колонка прошлого года из этого же отчёта (как её пересчитала компания). */
    comparative?: Record<string, number | boolean | null> | null;
    filing_date?: string | null; // YYYY-MM-DD (дата публикации)
    
    // Рыночные данные
    price_per_share?: number | null;  // Цена на дату окончания периода (report_date) - для расчёта мультипликаторов
    price_at_filing?: number | null;  // Цена на дату публикации (filing_date) - для анализа реакции рынка
    /** Размещённое (общее) количество акций, шт. */
    shares_issued?: number | null;
    /** Акции в обращении, шт. — опционально */
    shares_outstanding?: number | null;
    /** Средневзвешенное количество акций (для EPS), шт. — опционально */
    shares_weighted_avg?: number | null;
    /** Казначейские акции, шт. — опционально */
    treasury_shares?: number | null;
    
    // Финансовые показатели
    revenue?: number | null;
    net_income?: number | null;
    /** Фактическая отчётная прибыль по раскрытию, млн (если отличается от net_income) */
    net_income_reported?: number | null;
    operating_profit?: number | null;      // Операционная прибыль (EBIT), млн
    finance_costs?: number | null;         // Финансовые расходы, млн (положительное число)
    total_assets?: number | null;
    current_assets?: number | null;
    total_liabilities?: number | null;
    current_liabilities?: number | null;
    equity?: number | null;
    /** Неконтролирующая доля участия, млн. В equity не входит: там капитал
     *  акционеров материнской компании. Без неё баланс не сходится */
    non_controlling_interest?: number | null;
    /** Гудвил из баланса, млн — только от покупки бизнеса */
    goodwill?: number | null;
    /** Прочие НМА из баланса, млн — без гудвила */
    intangible_assets?: number | null;
    /** Денежные средства и эквиваленты (наличность), млн */
    cash_and_equivalents?: number | null;
    /** Финансовый долг, млн */
    debt?: number | null;
    /** Дивиденды на акцию за период, ВСЕГО (включая разовые) */
    dividends_per_share?: number | null;
    dividends_paid: boolean;
    /**
     * Разовая часть выплаты, входящая в dividends_per_share: спецдивиденд,
     * компенсация пропущенных лет, распределение от продажи актива.
     * Регулярная выплата = dividends_per_share − special_dividends_per_share.
     */
    special_dividends_per_share?: number | null;
    /** Причина разовой выплаты — показывается в подсказке к дивдоходности */
    special_dividends_note?: string | null;
    /** Есть привилегированные акции — для корректировки прибыли и FCF на обыкновенные */
    has_preferred_shares?: boolean;
    /** Дивиденды по привилегированным акциям за период, млн валюты отчёта */
    preferred_share_dividends?: number | null;

    // Банковские показатели (заполняются только для банков, определяется автоматически по сектору)
    // revenue при этом = Total Operating Income (NII + комиссии + трейдинг + прочее)
    net_interest_income?: number | null;   // Чистые процентные доходы, млн
    fee_commission_income?: number | null; // Чистые комиссионные доходы, млн
    operating_expenses?: number | null;    // Операционные расходы (до резервов), млн
    provisions?: number | null;            // Резерв ЗА ПЕРИОД, млн (положительное число)
    interest_income?: number | null;       // Процентные доходы (валовые), млн
    interest_expense?: number | null;      // Процентные расходы, млн (положительное число)
    gross_loans?: number | null;           // Кредиты клиентам до вычета резерва, млн
    loan_loss_allowance?: number | null;   // Накопленный резерв (ECL), млн
    npl_loans?: number | null;                  // Обесцененные: Стадия 3 + POCI, млн
    /** Ссуды с задержкой платежа свыше 90 дней, млн. Уже Стадии 3: та включает
     *  реструктуризации, по которым платежи идут. */
    npl_overdue_90?: number | null;
    customer_deposits?: number | null;     // Средства клиентов, млн
    cf_customer_deposits?: number | null;  // Δ средств клиентов из ОДДС, млн (со знаком)
    cf_customer_loans?: number | null;     // Δ кредитов клиентам из ОДДС, млн (обычно < 0)
    cf_other_float?: number | null;        // Δ прочих клиентских обязательств из ОДДС, млн
    loans_retail?: number | null;          // Кредиты физлицам (валовые), млн
    loans_corporate?: number | null;       // Кредиты юрлицам (валовые), млн
    deposits_retail?: number | null;       // Средства физлиц, млн
    deposits_corporate?: number | null;    // Средства юрлиц, млн
    risk_weighted_assets?: number | null;  // Активы, взвешенные по риску, млн
    capital_adequacy_ratio?: number | null; // Н1.0 общий / Total capital ratio, %
    capital_adequacy_core?: number | null;  // Н1.1 — базовый капитал, % (аналог CET1)

    // Денежные потоки (ОДДС) — для всех типов, кроме банков (для банков оставляют null)
    /** Операционный денежный поток (CF from operations), млн валюты */
    operating_cash_flow?: number | null;
    /** CAPEX — капитальные затраты, положительное число, млн валюты */
    capex?: number | null;
    /** Тело аренды (IFRS 16), положительный отток, млн */
    lease_principal?: number | null;
    /** Проценты по аренде, положительный отток, млн */
    lease_interest?: number | null;
    /** Проценты уплаченные (financing), положительный отток, млн */
    interest_paid?: number | null;
    /** Выплаты по долговым ЦБ (тело долга), положительный отток, млн — не в FCF */
    debt_principal?: number | null;
    /** Проценты полученные за период, млн — доход кассы. Заполняется у компаний
     *  с чистой кассой: оценка отделяет его от заработка бизнеса */
    interest_received?: number | null;
    /** Полученные проценты стоят в операционном потоке (иначе — в инвестиционном) */
    interest_received_in_ocf?: boolean | null;
    /** Депозиты и облигации сверх денег и эквивалентов на дату баланса, млн.
     *  Входят в кассу, которая в оценке считается отдельно от бизнеса */
    cash_investments?: number | null;
    /** Амортизация и износ (D&A), млн — для сравнения с CAPEX (будущий модуль анализа) */
    depreciation_amortization?: number | null;

    // Валюта
    currency: string; // "RUB" или "USD"
    exchange_rate?: number | null; // Обязателен для USD

    // ─── AI-извлечение (передаются при PUT после парсинга или правки аналитиком) ───
    auto_extracted?: boolean;
    verified_by_analyst?: boolean;
    extraction_notes?: string | null;
    extraction_model?: string | null;
    source_pdf_path?: string | null;
}

/**
 * Банковские показатели отчёта. Считает и раскрашивает бэкенд
 * (`bank_metrics.py`) — фронтенд только отображает, чтобы пороги не разошлись.
 */
export interface BankMetrics {
    roa: number | null;                     // Прибыль / активы, %
    net_interest_margin: number | null;     // ЧПД / активы, %
    cost_of_risk: number | null;            // Резерв за период / портфель, %
    npl_ratio: number | null;
    /** Чем посчитаны доля проблемных и покрытие: стадиями или просрочкой 90+ */
    npl_basis?: 'stage3' | 'overdue_90' | null;
    /** Биржа: комиссии / операционные доходы, % */
    fee_share?: number | null;
    /** Биржа: операционные расходы / комиссии, % */
    opex_to_fees?: number | null;
    /** Биржа: средства клиентов на балансе, млн ₽ */
    client_funds?: number | null;
    /** Биржа: средства клиентов к капиталу, × */
    client_funds_to_equity?: number | null;               // Обесцененные / портфель, %
    npl_coverage: number | null;            // Накопленный резерв / обесцененные, %
    loans_to_deposits: number | null;       // Чистые кредиты / средства клиентов, %
    cost_of_funding: number | null;         // Процентные расходы / средства клиентов, %
    capital_adequacy_ratio: number | null;  // Н1.0 общий, как раскрыл эмитент, %
    capital_adequacy_core: number | null;   // Н1.1 — базовый капитал, % (аналог CET1)
    capital_to_rwa: number | null;          // Капитал / RWA, % — сверка Н1.0
    retail_loans_share: number | null;      // Доля розницы в портфеле, %
    retail_deposits_share: number | null;   // Доля физлиц в средствах клиентов, %
    funding_spread: number | null;          // Стоимость фондирования − ключевая ставка, п.п.
    key_rate: number | null;                // Средняя ключевая ставка ЦБ за период, %
    gross_loans: number | null;             // Портфель до вычета резерва, млн
    net_loans: number | null;               // Портфель за вычетом резерва, млн
    /**
     * Откуда взяты потоковые числители (прибыль, ЧПД, резервы, процентные расходы):
     *   'ltm'              — фактические 12 месяцев из трёх отчётов, допущений нет;
     *   'prior_full_year'  — прошлогоднего промежуточного отчёта нет, взят
     *                        последний полный год: числа настоящие, но период
     *                        закончился раньше отчётной даты;
     *   'annualised'       — период умножен на 12/длину периода;
     *   'reported'         — годовой отчёт, приводить нечего.
     */
    flow_basis?: 'ltm' | 'prior_full_year' | 'annualised' | 'reported' | null;
    /** Чей финансовый бизнес описан: вся компания или сегмент внутри неё */
    segment?: 'lender' | 'hybrid' | 'exchange' | null;
    /** Свободный поток ядра — только у гибрида, млн ₽ */
    reported_fcf?: number | null;
    banking_flow?: number | null;
    banking_flow_basis?: 'cash_flow' | 'balance_delta' | null;
    core_fcf?: number | null;
    statuses: Record<string, 'good' | 'normal' | 'bad' | 'n/a'>;
    hints: Record<string, string>;
}

export interface FinancialReport extends FinancialReportCreate {
    /** Банковские показатели: считаются бэкендом только для report_type='bank'. */
    bank_metrics?: BankMetrics | null;
    /** Доля прибыли, выплаченная дивидендами, % — считает бэкенд для всех компаний. */
    dividend_payout?: number | null;
    /** Во сколько раз операционная прибыль покрывает проценты по долгу. */
    interest_coverage?: number | null;
    id: number;
    created_at?: string;
    updated_at?: string | null;
    // Автоматически рассчитанные поля в рублях (приходят с backend)
    price_per_share_rub?: number | null;
    price_at_filing_rub?: number | null;
    revenue_rub?: number | null;
    net_income_rub?: number | null;
    net_income_reported_rub?: number | null;
    total_assets_rub?: number | null;
    current_assets_rub?: number | null;
    total_liabilities_rub?: number | null;
    current_liabilities_rub?: number | null;
    equity_rub?: number | null;
    cash_and_equivalents_rub?: number | null;
    debt_rub?: number | null;
    /** Чистый долг = debt − cash (computed) */
    net_debt?: number | null;
    net_debt_rub?: number | null;
    dividends_per_share_rub?: number | null;
    /** Акции в обращении (вычислено на backend) */
    shares_outstanding_effective?: number | null;
    /** FCF = OCF − CAPEX − аренда − % аренды − тело долга (computed) */
    fcf?: number | null;
    /** Чистая прибыль для обыкновенных: net_income − pref dividends (computed) */
    adjusted_net_income?: number | null;
    /** FCF для обыкновенных: OCF − CAPEX − pref dividends (computed) */
    adjusted_fcf?: number | null;
    operating_cash_flow_rub?: number | null;
    capex_rub?: number | null;
    depreciation_amortization_rub?: number | null;
    fcf_rub?: number | null;
    adjusted_net_income_rub?: number | null;
    adjusted_fcf_rub?: number | null;

    // ─── AI-парсер / проверка аналитиком ────────────────────────────────
    /** Был ли отчёт создан автоматически через AI-парсинг PDF */
    auto_extracted?: boolean;
    /** Проверен ли отчёт финансовым аналитиком вручную */
    verified_by_analyst?: boolean;
    /** Заметки о нюансах извлечения (флаги для аналитика, допущения модели) */
    extraction_notes?: string | null;
    /** Идентификатор модели, создавшей черновик (например, 'openai:gpt-4o-mini') */
    extraction_model?: string | null;
    /** Путь к исходному PDF (если парсили из CLI) */
    source_pdf_path?: string | null;
    /** Копия исходного PDF на сайте — скачать и сверить; нет, если файла в хранилище нет */
    pdf?: ReportPdf | null;
    /** Когда аналитик отметил отчёт как проверенный */
    verified_at?: string | null;

    /** bank | general — с бэкенда, только для отображения */
    report_type?: string;
}

/** Файл отчёта в хранилище сайта: адрес, размер в байтах, контрольная сумма SHA-256. */
export interface ReportPdf {
    url: string;
    size: number | null;
    sha256: string | null;
}

/** Ответ эндпоинта POST /reports/parse-pdf */
export interface ParsePdfResponse {
    report: FinancialReport;
    auto_extracted: boolean;
    extraction_model: string;
    selected_pages: number;
    total_pages: number;
    warnings: string[];
}

/** Статус настройки LLM (GET /reports/ai/status) */
export interface LlmStatus {
    configured: boolean;
    provider: string;
    model: string;
    base_url: string;
}

/** Статус одного поля в diff-режиме сравнения */
export type ReportDiffStatus =
    | 'match'              // совпало
    | 'close'              // отличается < 1% (обычно округление)
    | 'mismatch'           // значимое расхождение
    | 'missing_ai'         // аналитик заполнил, модель не нашла
    | 'missing_existing'   // модель нашла, аналитик не заполнил
    | 'both_missing';      // оба пустые

/** Вид поля для форматирования в UI */
export type ReportFieldKind =
    | 'money_mln'
    | 'int'
    | 'float'
    | 'bool'
    | 'str'
    | 'date';

/** Одно поле в diff-таблице режима сравнения */
export interface ReportFieldDiff {
    field: string;
    label: string;
    kind: ReportFieldKind;
    existing_value: number | string | boolean | null;
    extracted_value: number | string | boolean | null;
    abs_diff: number | null;
    pct_diff: number | null;
    status: ReportDiffStatus;
    note: string | null;
}

/** Сводка режима сравнения */
export interface ComparisonSummary {
    total_fields: number;
    matched: number;
    close: number;
    mismatched: number;
    missing_in_ai: number;
    missing_in_existing: number;
    both_missing: number;
    max_pct_diff: number | null;
}

/** Ответ POST /reports/compare-pdf */
export interface ComparePdfResponse {
    ticker: string;
    fiscal_year: number;
    report_type: 'general' | 'bank';
    existing_report_id: number;
    existing_report_verified: boolean;
    extraction_model: string;
    selected_pages: number;
    total_pages: number;
    diffs: ReportFieldDiff[];
    summary: ComparisonSummary;
    /** Сырой ExtractedReport — «как увидела модель» */
    extracted: Record<string, unknown>;
}