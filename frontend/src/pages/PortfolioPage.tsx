import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { fetchBondMarket, fetchCurrencyMarket, fetchFundMarket, fetchFundamentals, fetchPortfolioMarket } from '../portfolio/api';
import { fetchMarketOverview } from '../services/market.api';
import { publicPrices, enrichReport } from '../portfolio/publicPrices';
import { currencyCode } from '../portfolio/currency';
import { useMoscowDay, usePortfolioSync } from '../portfolio/usePortfolioSync';
import { demoPortfolio } from '../portfolio/demo';
import { EMPTY_MARKET, type Import, type Ledger, type Market } from '../portfolio/ledger';
import { dateLabel, Operations, percent, PortfolioMethod, PositionTable, rub, signedRub, tone } from '../portfolio/PortfolioHistory';
import { DailyStatement, DateControls, PortfolioDate, PortfolioTrend } from '../portfolio/PortfolioDashboard';
import { investmentRows } from '../portfolio/investmentRows';
import { PositionAnalytics } from '../portfolio/PositionAnalytics';
import { money, netFlow, ranges, periodStart, periodMetrics } from '../portfolio/period';
import { AnalysisView } from '../portfolio/AnalysisView';
import { useBenchmarkSettings } from '../portfolio/BenchmarkComparison';
import { accountHistory, accountLedger, brokerSum, brokerValuation, combinedHistory, comparablePerformance, performanceForCoveredAccounts, snapshotPositions } from '../portfolio/accounts';
import { forgetAccount, mergeBrokerSnapshots, normalizeImport, saveAccounts, savedAccounts } from '../portfolio/storage';
import { moneyFund, isGovernmentBond } from '../portfolio/instrumentLabels';
import './CompanyDetail.css';
import '../components/CompanyVerdict.css';
import '../components/PriceChart.css';
import './MarketScreen.css';
import './PortfolioPage.css';

const PortfolioConnect = lazy(() => import('../portfolio/PortfolioConnect'));
const PortfolioRisk = lazy(() => import('../portfolio/PortfolioRisk'));
const VIEWS = [['overview','Обзор'], ['positions', 'Активы'], ['returns','Доходность'], ['allocation','Диверсификация'], ['income','Дивиденды и купоны'], ['tax','Налоги'], ['risk', 'Оценка по Грэму'], ['operations', 'Операции']] as const;
type View = typeof VIEWS[number][0];
const WEEK = 7 * 86_400_000;

const sortedTickers = (tickers: string[]) => Array.from(new Set(tickers.filter(Boolean))).sort();

type SupplementalQuotes = {instruments?: Market['instruments']; fx?: Market['fx']; failed: string[]};

function combineSupplementalQuotes(results: UseQueryResult<SupplementalQuotes>[]) {
  return {
    instruments: Object.assign({}, ...results.map(result => result.data?.instruments)) as Market['instruments'],
    fx: Object.assign({}, ...results.map(result => result.data?.fx)) as Market['fx'],
    pending: results.filter(result => result.isLoading).length,
    failed: results.flatMap(result => result.data?.failed ?? []),
    retry: results.filter(result => result.isError || result.data?.failed.length).map(result => result.refetch),
  };
}

const emptyLedger: Ledger = {days: [], positions: []};

// Publish a complete response immediately. For slow or unavailable sources
// show partial results at bounded intervals instead of replaying every tick.
type QuoteBatch = {project: Market; exchange: Market['instruments']; fx: Market['fx']};

function useMarketBatch(accounts: Import[], incoming: QuoteBatch, pending: boolean) {
  const [batch, setBatch] = useState<{accounts: Import[]; market: QuoteBatch}>();
  const latest = useRef(incoming);
  useEffect(() => { latest.current = incoming; }, [incoming]);
  useEffect(() => {
    if (!pending) { setBatch(undefined); return; }
    const timer = window.setInterval(() => {
      const market = latest.current;
      setBatch(old => old?.accounts === accounts && old.market === market ? old : {accounts, market});
    }, 500);
    return () => window.clearInterval(timer);
  }, [accounts, pending]);
  return !pending ? incoming : batch?.accounts === accounts ? batch.market : null;
}

export default function PortfolioPage() {
  const today = useMoscowDay();
  const demo = useMemo(() => demoPortfolio(today), [today]);
  const [local, setLocal] = useState<Import[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [accountId, setAccountId] = useState('demo');
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [period, setPeriod] = useState('12');
  const [showDetails, setShowDetails] = useState(false);
  const [included, setIncluded] = useState<string[]>([]);
  const [customStart, setCustomStart] = useState<string | null>(null);
  const [positionScope, setPositionScope] = useState<'open' | 'closed'>('open');
  const [view, setView] = useState<View>('overview');
  const [dailyOperations, setDailyOperations] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [connect, setConnect] = useState(false);
  const [remove, setRemove] = useState(false);
  const [storageError, setStorageError] = useState('');
  const detailRef = useRef<HTMLElement>(null);
  const initialRead = useRef<Promise<Import[]> | null>(null);

  useEffect(() => {
    let active = true;
    initialRead.current ??= savedAccounts();
    initialRead.current.then(accounts => {
      if (!active) return;
      initialRead.current = null;
      if (process.env.NODE_ENV === 'production') accounts = accounts.filter(item => item.source === 'report');
      setLocal(accounts.map(normalizeImport));
      setLoaded(true);
      const newest = [...accounts].sort((a, b) => b.asOf.localeCompare(a.asOf))[0];
      if (newest) setAccountId(accounts.length > 1 && !accounts.some(a=>a.source==='report') ? 'all' : newest.account.id);
    }).catch(() => { if (active) { setStorageError('Хранилище браузера недоступно.'); setLoaded(true); } });
    return () => { active = false; };
  }, []);

  const selected = local.find(item => item.account.id === accountId);
  const accounts = useMemo(() => {
    if (accountId === 'all' && local.length) return local;
    if (accountId === 'group') {
      const group = local.filter(item => included.includes(item.account.id));
      if (group.length) return group;
    }
    return [selected ?? demo.account];
  }, [accountId, included, local, selected, demo.account]);
  const real = accounts[0] !== demo.account;
  const report = accounts.some(item => item.source === 'report');
  const online = real && !report && process.env.NODE_ENV !== 'production';
  const publicMarket = useQuery({
    queryKey: ['public-daily-prices'], queryFn: ({signal}) => publicPrices(signal),
    enabled: false, staleTime: 300_000, retry: false,
  });
  const sync = usePortfolioSync(accounts, !online || temporary || connect || remove, setLocal);
  const oldest = accounts.filter(item => !item.account.closed).map(item => item.asOf).sort()[0];
  const data = useMemo(() => combinedHistory(accounts), [accounts]);
  const lastDay = data.lastDay;
  const firstDay = data.firstDay;
  const importTimes = Array.from(new Set(accounts.filter(a => !a.account.closed)
    .map(a => dateLabel(a.asOf.slice(0,10)) + ' ' + a.asOf.slice(11,16))));
  const day = pickedDay && pickedDay >= firstDay && pickedDay <= lastDay ? pickedDay : lastDay;
  const end = day;
  const start = periodStart(period, end, firstDay, customStart ?? firstDay);
  const benchmark = useBenchmarkSettings(start);
  const periodLabel = period === 'all' ? 'Всё время' :
    period === 'ytd' ? day.slice(0, 4) + ' год' : dateLabel(start) + ' – ' + dateLabel(day);
  const allTickers = useMemo(() => sortedTickers([
    ...data.operations.filter(op => ['buy', 'sell', 'transfer_in', 'transfer_out', 'redeem', 'amortization'].includes(op.type))
      .map(op => op.ticker),
    ...accounts.flatMap(account => Object.keys(account.broker.positions)),
  ].filter(ticker => /^[A-Z0-9._-]{1,24}$/.test(ticker))), [data.operations, accounts]);
  const quotes = useQuery({
    queryKey: ['portfolio-market', allTickers, firstDay, lastDay],
    queryFn: ({ signal }) => fetchPortfolioMarket(allTickers, firstDay, lastDay, signal),
    enabled: online && (firstDay < lastDay || data.operations.length > 0 || allTickers.length > 0),
    staleTime: 300_000,
    refetchInterval: lastDay === today ? 300_000 : false,
    retry: false,
  });
  const supplemental = useMemo((): [string, string][] => {
    const starts = new Map<string, string>();
    const needsExchange = (ticker: string) => isGovernmentBond(ticker) || !!moneyFund(ticker) || ticker === 'TRUR' || ticker === 'SBER';
    for (const item of data.operations) {
      if (needsExchange(item.ticker) && !starts.has(item.ticker)) starts.set(item.ticker, item.date);
    }
    for (const account of accounts) {
      for (const ticker of Object.keys(account.broker.positions)) {
        if (needsExchange(ticker) && !starts.has(ticker)) starts.set(ticker, firstDay);
      }
    }
    return Array.from(starts);
  }, [accounts, data.operations, firstDay]);
  const currencies = useMemo(() => sortedTickers([
    ...accounts.flatMap(account => (account.broker.currencies ?? []).map(currency => currency.code)),
    ...data.operations.flatMap(op => [op.currency, op.counterCurrency]),
    ...Object.values(data.instruments).map(instrument => instrument.priceCurrency),
  ].flatMap(code => (code && currencyCode(code)) || [])), [accounts, data.operations, data.instruments]);
  const extraQuotes = useQueries({
    queries: !online ? [] : [
      ...supplemental.map(([ticker, since]) => ({
        queryKey: ['portfolio-exchange-market', ticker, since, lastDay],
        queryFn: ({signal}: {signal: AbortSignal}): Promise<SupplementalQuotes> => !isGovernmentBond(ticker)
          ? fetchFundMarket(ticker, since, lastDay, signal) : fetchBondMarket([[ticker, since]], lastDay, signal),
        staleTime: 300_000,
        retry: false,
      })),
      ...currencies.map(currency => ({
        queryKey: ['portfolio-currency-market', currency, firstDay, lastDay],
        queryFn: ({signal}: {signal: AbortSignal}): Promise<SupplementalQuotes> => fetchCurrencyMarket([currency], firstDay, lastDay, signal),
        staleTime: 300_000,
        retry: false,
      })),
    ],
    combine: combineSupplementalQuotes,
  });
  const liveReady = !online || (!quotes.isLoading && extraQuotes.pending === 0);
  const incoming = useMemo(() => ({
    project: quotes.data ?? EMPTY_MARKET, exchange: extraQuotes.instruments, fx: extraQuotes.fx,
  }), [quotes.data, extraQuotes.instruments, extraQuotes.fx]);
  const batch = useMarketBatch(accounts, incoming, !liveReady);
  const calculating = !loaded || !batch;
  const market = useMemo(() => {
    if (!real) return demo.market;
    if (report) return { ...EMPTY_MARKET, instruments: enrichReport(data.instruments, publicMarket.data) };
    if (!batch) return EMPTY_MARKET;
    const {project} = batch;
    const instruments = { ...data.instruments };
    for (const [ticker, listed] of Object.entries(project.instruments)) {
      const imported = instruments[ticker];
      instruments[ticker] = imported ? {...listed, ...imported, id: listed.id ?? imported.id, kind: listed.kind ?? imported.kind, logoUrl: listed.logoUrl ?? imported.logoUrl,
        splits: listed.splits.length ? listed.splits : imported.splits,
        prices: Array.from(new Map([...listed.prices, ...imported.prices])).sort(([a],[b]) => a.localeCompare(b)),
      } : listed;
    }
    for (const [ticker, exchange] of Object.entries(batch.exchange)) {
      const imported = data.instruments[ticker];
      const listed = instruments[ticker];
      instruments[ticker] = {
        ...listed, ...exchange, id: listed?.id ?? exchange.id, logoUrl: listed?.logoUrl ?? exchange.logoUrl,
        name: listed?.name && listed.name !== ticker ? listed.name : exchange.name,
        splits: listed?.splits?.length ? listed.splits : exchange.splits,
        accruals: {...exchange.accruals, ...imported?.accruals},
        prices: Array.from(new Map([...listed?.prices ?? [], ...exchange.prices]))
          .sort(([a],[b]) => a.localeCompare(b)),
      };
    }
    return { benchmarks: project.benchmarks, instruments, fx: batch.fx };
  }, [batch, demo, real, report, data.instruments, publicMarket.data]);
  const history = useMemo(() => accountHistory(market, lastDay), [market, lastDay]);
  const latestLedger = useMemo(() => calculating ? emptyLedger : accountLedger(accounts, market, lastDay, history),
    [accounts, market, lastDay, calculating, history]);
  const ledger = useMemo(() => calculating || day === lastDay ? latestLedger : accountLedger(accounts, market, day),
    [accounts, market, day, lastDay, latestLedger, calculating]);
  const snapshot = ledger.days.at(-1)?.date === day ? ledger.days.at(-1) : undefined;
  const visible = useMemo(() => latestLedger.days.filter(row => row.date >= start && row.date <= end),
    [latestLedger, start, end]);
  const metrics = useMemo(() => periodMetrics(visible), [visible]);
  const covered = useMemo(() => calculating || metrics.profit !== null || accounts.length < 2 ? null :
    performanceForCoveredAccounts(accounts, market, start, end, history), [accounts, market, start, end, metrics.profit, history, calculating]);
  const comparisonScope = useMemo(() => calculating || covered || (metrics.profit !== null && metrics.twr !== null) ? null :
    comparablePerformance(accounts, market, start, end, visible, history), [accounts, market, start, end, visible, metrics, covered, history, calculating]);
  const scopeLabel = comparisonScope ? dateLabel(comparisonScope.from) + ' – ' + dateLabel(comparisonScope.to) +
    (comparisonScope.accounts.length < accounts.length ? ` · ${comparisonScope.accounts.length} из ${accounts.length} счетов` : '') : '';
  const block = Math.floor((Date.parse(lastDay) - Date.parse(day)) / WEEK) * 7;
  const recent = latestLedger.days.slice(
    Math.max(0, latestLedger.days.length - block - 7), latestLedger.days.length - block,
  );
  const positions = useMemo(() => snapshotPositions(accounts, market, day, ledger.positions), [accounts, market, day, ledger.positions]);
  const journal = useMemo(() => {
    const investments = !calculating && view === 'operations' ? investmentRows(accounts, market, day, positions, start).rows : [];
    return {
      sales: new Map(investments.flatMap(row => row.r.sales.map(sale => [sale.accountId + '/' + sale.id, sale] as const))),
      lots: new Map(investments.flatMap(row => row.r.lots.map(lot => [lot.id, lot] as const))),
    };
  }, [accounts, market, day, positions, start, view, calculating]);
  const activeTickers = useMemo(() => sortedTickers(positions.filter(item => item.instrument?.id != null)
    .map(item => item.ticker)), [positions]);
  const overview = useQuery({
    queryKey: ['market-overview'], queryFn: fetchMarketOverview,
    enabled: !report && view === 'risk' && day === today, staleTime: 30 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
  });
  const fundamentals = useQuery({
    queryKey: ['portfolio-fundamentals', activeTickers, day],
    queryFn: ({ signal }) => fetchFundamentals(activeTickers, day, signal),
    enabled: !calculating && view === 'risk' && online && !!activeTickers.length,
    staleTime: 300_000,
  });

  // GetPortfolio is intraday. Compare only units and cash, not daily close prices.
  const relevantNotices = useMemo(() => {
    if (!real) return [];
    return accounts.flatMap(item => item.notices.filter(note => {
      const ticker = /^Нет (?:надёжной рублёвой истории цен|истории котировок) для ([A-Z0-9._@-]+)\.$/.exec(note)?.[1];
      if (!ticker || day !== lastDay || item.broker.positions[ticker]) return true;
      return item.operations.some(op => op.ticker === ticker && op.date >= start && op.date <= day);
    }).map(note => item.account.name + ' · ' + note));
  }, [accounts, day, lastDay, real, start]);
  const discrepancies = useMemo(() => {
    if (!real || !liveReady) return [];
    return accounts.flatMap(item => {
      const ledger = history.snapshot(item);
      const cashGap = item.broker.cash === null ? 0 : (ledger.days.at(-1)?.cash ?? 0) - item.broker.cash;
      const quantities = new Map(ledger.positions.map(p => [p.ticker, p.quantity]));
      const mismatch = sortedTickers([...Object.keys(item.broker.positions), ...Array.from(quantities.keys())])
        .filter(t => Math.abs((item.broker.positions[t] ?? 0) - (quantities.get(t) ?? 0)) > 1e-6);
      const notes = [];
      if (Math.abs(cashGap) > 2) notes.push(`Расхождение по деньгам: ${signedRub(cashGap)}.`);
      if (mismatch.length) notes.push('Расхождение по количеству: ' + mismatch.join(', ') + '.');
      return notes.map(note => item.account.name + ' · ' + note);
    });
  }, [real, accounts, liveReady, history]);
  const disagreement = discrepancies.length > 0;
  const foreign = real && accounts.some(item => item.broker.foreign);
  const legacyFx = real && data.operations.some(op => op.type === 'unmapped' && op.note === 'Операция в валюте или с производным инструментом');
  const incomplete = Boolean(snapshot && (snapshot.missing || snapshot.issues || snapshot.stale));
  const hasAttention = incomplete || disagreement || foreign || legacyFx || relevantNotices.length > 0;
  const reliable = liveReady;
  const broker = real ? brokerValuation(accounts, day) : null;
  const brokerNav = broker?.total ?? null;
  const cashValue = broker?.cashValue ?? null;
  const rebuiltNav = cashValue !== null && positions.every(position => position.value !== null && !position.stale) ?
    cashValue + positions.reduce((sum, position) => sum + (position.value ?? 0), 0) : null;
  const currentNav = brokerNav ?? (calculating ? null : rebuiltNav ?? snapshot?.nav ?? null);
  const brokerCash = real ? brokerSum(accounts, day, 'cash') : null;
  const cash = brokerCash ?? (!snapshot?.issues ? snapshot?.cash ?? null : null);
  const cumulative = useMemo(() => money(latestLedger.days.reduce((sum, row) => row.date <= day ? sum + netFlow(row) : sum, 0)), [latestLedger, day]);
  const headline = covered?.metrics ?? metrics;
  const coverageLabel = covered ? `За период · ${covered.count} из ${accounts.length} счетов` : null;
  const capital = headline.opening === null ? null : headline.opening +
    (covered?.days ?? visible).reduce((sum, row) => sum + row.flows.deposit + row.securitiesIn, 0);
  const simpleReturn = headline.profit !== null && capital !== null && capital > 0 ? headline.profit / capital : null;
  const payoutStart = periodStart('12', day, firstDay, firstDay);
  const payouts = latestLedger.days.filter(row => row.date >= payoutStart && row.date <= day)
    .reduce((sum, row) => sum + row.flows.dividend + row.flows.coupon + row.flows.interest, 0);
  const payoutYield = currentNav !== null && currentNav > 0 ? payouts / currentNav : null;
  const staleSnapshot = real && oldest && lastDay < today && !sync.progress && !sync.error;
  const partialData = extraQuotes.retry.length > 0 || incomplete || legacyFx || quotes.isError || covered || comparisonScope;
  const dataWarning = disagreement ? 'Есть расхождения' : partialData ? 'Неполные данные' :
    relevantNotices.length ? 'Замечания импорта' : '';
  const accountOptions = [
    ...(local.length > 1 ? [['all', `Все счета (${local.length})`], ['group', 'Выбранные счета']] : []),
    ...local.map(({ account, source }) => [account.id, source === 'report' ? account.name : `${account.name.trim() || 'Счёт'} · ${account.id.slice(-4)}${account.closed ? ' · закрыт' : ''}`]),
    ['demo', 'Демо-портфель'],
  ];

  function selectAccount(id: string) {
    setAccountId(id);
    setShowDetails(false);
    setPickedDay(null);
    setCustomStart(null);
    setRemove(false);
  }

  function selectDay(next: string) {
    if (next < firstDay || next > lastDay) return;
    setPickedDay(next === lastDay ? null : next);
  }

  function selectPeriod(next: string) {
    if (next === 'custom' && !customStart) setCustomStart(start);
    setPeriod(next);
    if (next === 'today') setPickedDay(null);
  }

  function openDailyOperations() {
    setDailyOperations(true);
    setView('operations');
    detailRef.current?.focus({ preventScroll: true });
    detailRef.current?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }

  async function onImport(result: Import[], preview = false) {
    result = result.map(item => item.source === 'report' ? normalizeImport(item) : normalizeImport(mergeBrokerSnapshots(local.find(old => old.account.id === item.account.id), item)));
    try {
      if (!preview) await saveAccounts(result);
      setTemporary(preview);
    } catch {
      throw new Error('Не удалось сохранить историю в браузере. Проверьте доступ к хранилищу сайта.');
    }
    setLocal(previous => [...previous.filter(item => !result.some(r => r.account.id === item.account.id)), ...result]);
    setAccountId(result[0].source === 'report' ? result[0].account.id : result.length > 1 || (accountId === 'all' && local.length > 1) ? 'all' : result[0].account.id);
    setPickedDay(null);
    setCustomStart(null);
    setPositionScope('open');
    if (result[0].source === 'report' || view !== 'risk') setView('positions');
  }

  return <main className="company-detail-container cd-page pf">
    <header className="pf-masthead">
      <div className="pf-title">
        <h1 className="cd-name">Портфель</h1>
        {local.length > 0 ? <label className="pf-account">
          <span aria-hidden="true">{accountOptions.find(([id]) => id === accountId)?.[1]}</span>
          <select aria-label="Брокерский счёт" value={accountId} onChange={event => {
            if (event.target.value === 'group') setIncluded(local.map(item => item.account.id));
            selectAccount(event.target.value);
          }}>
            {accountOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label> : <span>{loaded ? 'Демо-портфель' : 'Открываем счета…'}</span>}
      </div>
      <div className="pf-broker-actions">
        {real && <span className={staleSnapshot ? 'pf-warn-text' : undefined}>
          {staleSnapshot ? 'График доступен по ' : 'Данные на '}{dateLabel(lastDay)}
          {oldest?.includes('T') && ' · ' + oldest.slice(11, 16) + ' МСК'}
        </span>}
        {sync.canSync && <button className="pf-text-button" type="button" disabled={!!sync.progress}
          title="Автоматически каждые 15 минут, пока портфель открыт" onClick={sync.refresh}>
          {sync.progress || 'Обновить'}
        </button>}
        <button className="pf-text-button" type="button" onClick={() => setConnect(true)}>
          {report ? 'Обновить отчёт' : real ? 'Загрузить счета' : 'Подключить Т‑Инвестиции'} <span aria-hidden="true">→</span>
        </button>
      </div>
    </header>
    {accountId === 'group' && <fieldset className="pf-inline-filters"><legend>Включить в расчёт</legend>
      {local.map(item => <label key={item.account.id}><input type="checkbox" checked={included.includes(item.account.id)}
        disabled={included.length === 1 && included[0] === item.account.id} onChange={e => setIncluded(e.target.checked
          ? [...included,item.account.id] : included.filter(id => id !== item.account.id))} />{item.account.name} · {item.account.id.slice(-4)}</label>)}
    </fieldset>}

    <section className="pf-dashboard" aria-label="Снимок портфеля">
      <div className="pf-invest-summary pf-headline">
        <div>
          <span>Стоимость портфеля{day !== lastDay && ' на ' + dateLabel(day)}</span>
          <strong>{rub(currentNav)}</strong>
          <small>Чистые взносы<span className="pf-desktop-unit"> за всё время</span> · {visible.length ? signedRub(cumulative) : '—'}</small>
        </div>
        <div>
          <span>Прибыль за период</span>
          <strong className={tone(headline.profit)}>{signedRub(headline.profit)}</strong>
          <small>{coverageLabel ?? (headline.profit === null && liveReady && !calculating
            ? 'Недостаточно данных' : dateLabel(start) + ' – ' + dateLabel(day))}</small>
        </div>
        <div>
          <span>Доходность за период</span>
          <strong className={tone(headline.capitalReturn)}>{percent(headline.capitalReturn, true)}</strong>
          <small title="Доходность по методу Modified Dietz">
            {coverageLabel ?? 'С учётом дат пополнений и выводов'}
          </small>
        </div>
        <div>
          <span className="pf-desktop-unit">Дивиденды, купоны и проценты</span>
          <span className="pf-mobile-unit">Выплаты</span>
          <strong>{visible.length ? rub(payouts) : '—'}</strong>
          <small>За 12 месяцев{payoutYield !== null && ' · ' + percent(payoutYield) + ' от стоимости'}</small>
        </div>
      </div>
      <div className="pf-dashboard-balances">
        <span>Деньги на счёте <b>{rub(cash)}</b></span>
        <span>Чистые пополнения за период <b>{calculating ? '—' : signedRub(metrics.net)}</b></span>
        {snapshot?.pnl != null && <span>Результат за день <b className={tone(snapshot.pnl)}>{signedRub(snapshot.pnl)}</b></span>}
        {real && !liveReady && <span role="status">Загружаем котировки · запросов осталось {extraQuotes.pending + Number(quotes.isLoading)}</span>}
        <button type="button" className={'pf-data-toggle' + (dataWarning ? ' pf-warn-text' : '')}
          aria-expanded={showDetails} aria-controls="pf-data-details" onClick={() => setShowDetails(open => !open)}>
          {dataWarning || (accounts.length > 1 ? 'Счета и расчёт' : 'О расчёте')}
        </button>
      </div>
      <div id="pf-data-details" hidden={!showDetails}>
        {accounts.length > 1 && <div className="pf-account-summary">
          <div className="pf-table-scroll"><table className="pf-table"><thead><tr>
            <th>Счёт</th><th>Дата импорта</th><th>Деньги</th><th>Стоимость</th>
          </tr></thead><tbody>{accounts.map(item => <tr key={item.account.id}>
            <th><button type="button" className="pf-text-button" onClick={() => selectAccount(item.account.id)}>
              {item.account.name} · {item.account.id.slice(-4)}</button></th>
            <td>{dateLabel(item.asOf.slice(0, 10))}</td><td>{rub(item.broker.cash)}</td>
            <td>{rub(item.broker.total ?? (item.account.closed ? 0 : null))}</td>
          </tr>)}</tbody></table></div>
        </div>}
        {comparisonScope && <p>Доступный участок · {scopeLabel}. Прибыль {signedRub(comparisonScope.profit)}, TWR {percent(comparisonScope.twr, true)}.</p>}
        <p>Прибыль за период — изменение стоимости за вычетом чистых пополнений. Доходность учитывает даты движения денег.
          {simpleReturn !== null && <> Отношение прибыли ко всем взносам{covered && ` (${covered.count} из ${accounts.length} счетов)`} · {percent(simpleReturn, true)}.</>}
        </p>
        {extraQuotes.retry.length > 0 && <div>
          Часть рыночных данных недоступна{extraQuotes.failed.length ? ' · ' + extraQuotes.failed.join(', ') : ''}.
          <button className="pf-text-button" type="button" onClick={() => {
            for (const refetch of extraQuotes.retry) void refetch();
          }}>Повторить</button>
        </div>}
        {legacyFx && <div>
          Старый импорт сохранил часть валютных операций без суммы в валюте и количества.
          <button className="pf-text-button" type="button" onClick={() => setConnect(true)}>Обновить импорт</button>
        </div>}
        {hasAttention && liveReady && <div>
          <ul>
            {!!snapshot?.missing && <li>Позиций без цены на эту дату — {snapshot.missing}.</li>}
            {!!snapshot?.stale && <li>Позиций с котировкой старше семи дней — {snapshot.stale}.</li>}
            {!!snapshot?.issues && <li>Событий или позиций, требующих сверки — {snapshot.issues}. Типы событий видны в журнале.</li>}
            {discrepancies.map(note => <li key={note}>{note}</li>)}
            {foreign && <li>Операции и остатки в USD, EUR и CNY пересчитываются по курсам Банка России.</li>}
          </ul>
          {relevantNotices.length > 0 && <details className="pf-import-notices">
            <summary>Замечания импорта ({relevantNotices.length})</summary>
            <ul>{Array.from(new Set(relevantNotices)).map(note => <li key={note}>{note}</li>)}</ul>
          </details>}
          <p>Исторические оценки строятся по известным операциям и котировкам. Пробелы показаны по датам.</p>
        </div>}
      </div>
    </section>
    {report && <p className="pf-notice">Локальный отчёт · {temporary ? 'до перезагрузки' : 'сохранён в браузере'}. Для обновления операций загрузите новый полный отчёт.{' '}
      {publicMarket.data ? 'Добавлена общая история рынка за три года.' : 'Используются только цены из файла.'}{' '}
      <button type="button" className="pf-text-button" disabled={publicMarket.isFetching} onClick={()=>void publicMarket.refetch()}>
        {publicMarket.isFetching ? 'Загрузка…' : 'Загрузить котировки всего рынка без передачи состава портфеля'}
      </button>{publicMarket.isError && ' Загрузка не удалась.'}{' '} {view === 'risk' && 'Фундаментальные данные по бумагам из отчёта не запрашиваются.'}</p>}
    {sync.error && <p className="pf-notice" role="alert">
      Не удалось обновить все счета. {sync.error} Показаны последние сохранённые данные.
    </p>}
    {storageError && <p className="pf-notice" role="alert">{storageError}</p>}
    {quotes.isError && online && <div className="pf-notice" role="alert">
      Рыночные данные Graham Analyzer не загрузились.
      <button className="pf-text-button" type="button" onClick={() => quotes.refetch()}>Повторить</button>
    </div>}
    {real && !data.operations.length && <p className="pf-notice" role="status">Брокер не вернул операций по этому счёту.</p>}

    <section className="pf-detail" ref={detailRef} tabIndex={-1} aria-label="Детали портфеля">
      <nav className="sc-switch pf-tabs" aria-label="Детали портфеля">
        {VIEWS.map(([key, label]) => <button key={key} type="button" className={view === key ? 'is-on' : undefined}
          aria-current={view === key ? 'page' : undefined}
          onClick={() => {
            setDailyOperations(false);
            setView(key);
          }}>{label}</button>)}
      </nav>

      <div className="pf-shared-period">
        <div className="pf-periods" role="group" aria-label="Период">
          {ranges.map(([key,label]) => <button key={key} type="button"
            aria-pressed={period === key} onClick={() => selectPeriod(key)}
            title={period === key ? dateLabel(start) + ' – ' + dateLabel(day) : undefined}>{label}</button>)}
        </div>
        <div className="pf-period-dates">
          {period === 'custom' && <label>С <PortfolioDate label="Начало периода" min={firstDay} max={day}
            value={start} onChange={setCustomStart} /></label>}
          <DateControls day={day} first={period === 'custom' ? start : firstDay} last={lastDay} onDay={selectDay} />
        </div>
      </div>

      {!calculating && view === 'overview' && <div className="cd-overview pf-overview">
      <div className="cd-overview-main pf-overview-main">
        <PortfolioTrend days={visible} market={market} start={start} recent={recent} selected={day} covered={covered} accountCount={accounts.length}
          reliable={reliable} onDay={selectDay} benchmark={benchmark} />
        <PortfolioMethod days={visible} />
      </div>
      <DailyStatement snapshot={snapshot} cash={cash} day={day} reliable={reliable} onOperations={openDailyOperations} />
    </div>}

      {view === 'risk' && online && <div className="pf-panel-hint">
        {temporary && 'Только до перезагрузки · '}Снимки брокера (МСК) · {importTimes.join(' / ') || 'нет'}
        {day < lastDay ? ' · Выбрана историческая дата' : lastDay < today ? ' · Данные за прошлую дату' : ''}
        {' '}<button type="button" className="pf-text-button" onClick={() => setConnect(true)}>Обновить у брокера</button>
      </div>}
      {!calculating && view === 'positions' && <>
        <PositionAnalytics key={accountId} accounts={accounts} market={market} day={day} positions={positions} start={period === 'all' ? undefined : start} nav={currentNav}
          scope={positionScope} onScope={setPositionScope} period={periodLabel} />
        {positionScope === 'open' && positions.length > 0 && <details className="pf-allocation">
          <summary>Доли позиций и котировки</summary>
          <PositionTable accounts={accounts} positions={positions} nav={currentNav} cash={cash} day={day} fx={market.fx} />
        </details>}
        {positions.some(p => p.instrument?.kind === 'bond') && <p className="pf-footnote">В оценку облигаций включён НКД. Если для даты нет НКД, оценка недоступна.</p>}
      </>}
      {!calculating && ['overview','returns','income','tax','allocation'].includes(view) && <AnalysisView key={accounts.map(a=>a.account.id).join(',')+start+day} view={view} days={visible}
        market={market} start={start} day={day} accounts={accounts} positions={positions} nav={currentNav} cash={cash}
        reliable={reliable} covered={covered} recentCoverage={comparisonScope} recentCoverageLabel={scopeLabel} benchmark={benchmark} />}
      {view === 'risk' && <Suspense fallback={<p role="status">Загружаем анализ портфеля…</p>}>
        {calculating ? <p role="status">Уточняем состав портфеля перед расчётом долей…</p> :
        <PortfolioRisk overview={overview.isError ? undefined : overview.data} today={today}
          loadingMarket={overview.isLoading && day === today} accounts={accounts} market={market} day={day} cash={cashValue ?? cash} positions={positions} nav={currentNav} model={report ? undefined : real ? fundamentals.data : demo.model}
          pending={fundamentals.isFetching} error={fundamentals.isError} />}
      </Suspense>}
      {!calculating && view === 'operations' && <>
        <button type="button" className="pf-text-button pf-history-link" onClick={() => {
          setPositionScope('closed');
          setView('positions');
        }}>История закрытых позиций <span aria-hidden="true">→</span></button>
        <Operations rows={visible.flatMap(row => row.operations)} day={day} daily={dailyOperations} onDaily={setDailyOperations}
          sales={journal.sales} lots={journal.lots} singleAccount={accounts.length === 1 ? accounts[0].account.id : undefined} />
      </>}
    </section>


    {selected && !temporary && <div className="pf-local-actions">
      {remove ? <>
        <span>Удалить историю этого счёта из браузера?</span>
        <button className="pf-text-button" type="button" onClick={() => setRemove(false)}>Отмена</button>
        <button className="pf-text-button pf-error" type="button" onClick={async () => {
          try {
            await forgetAccount(selected.account.id);
            setLocal(items => items.filter(item => item.account.id !== selected.account.id));
            setAccountId('demo');
            setRemove(false);
            setPickedDay(null);
            setCustomStart(null);
          } catch { setStorageError('Не удалось удалить историю из этого браузера.'); }
        }}>Удалить</button>
      </> : <button className="pf-text-button pf-muted" type="button" onClick={() => setRemove(true)}>Удалить локальную копию</button>}
    </div>}
    {connect && <Suspense fallback={<p role="status">Открываем подключение…</p>}>
      <PortfolioConnect allowPreview={!local.length || temporary} current={selected?.account.id} onClose={() => setConnect(false)} onImport={onImport} />
    </Suspense>}
  </main>;
}
