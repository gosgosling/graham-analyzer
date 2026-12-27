import { useId, useMemo, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { netFlow } from './period';
import { benchmarkComparison, indicativeSeries, partialChartSeries } from './analysisSeries';
import { BenchmarkHover, BenchmarkSummary, type BenchmarkSettings } from './BenchmarkComparison';
import { hasLine, isolatedDot, returnKeys, valuationKeys } from './historyChart';
import { addDays, EMPTY_MARKET, type Day, type Market } from './ledger';
import { dateLabel, percent, rub, shortDate, signedRub, tone } from './PortfolioHistory';

const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 2 });
const thousands = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const dayName = new Intl.DateTimeFormat('ru-RU', { weekday: 'short', timeZone: 'UTC' });
const monthYear = new Intl.DateTimeFormat('ru-RU', {month: 'short', year: '2-digit', timeZone: 'UTC'});
const navColor = 'var(--color-chart-line-1)';
const partialColor = 'var(--color-success-text)';

export function PortfolioDate({ label, value, min, max, onChange }: {
  label: string; value: string; min: string; max: string; onChange: (day: string) => void;
}) {
  return <span className="pf-date-field">
    <span aria-hidden="true">{dateLabel(value)}</span>
    <input type="date" aria-label={label} min={min} max={max} value={value}
      onChange={event => {
        const next = event.target.value;
        if (next >= min && next <= max) onChange(next);
      }} />
  </span>;
}

export function DateControls({ day, first, last, onDay }: {
  day: string;
  first: string;
  last: string;
  onDay: (day: string) => void;
}) {
  return <div className="pf-date">
    <div className="pf-date-control">
      <button type="button" aria-label="Предыдущий день" disabled={day === first}
        onClick={() => onDay(addDays(day, -1))}>‹</button>
      <PortfolioDate label="Конец периода" min={first} max={last} value={day} onChange={onDay} />
      <button type="button" aria-label="Следующий день" disabled={day === last}
        onClick={() => onDay(addDays(day, 1))}>›</button>
    </div>
    {day !== last && <button className="pf-text-button pf-latest" type="button" onClick={() => onDay(last)}>
      К последней дате
    </button>}
  </div>;
}

export function PortfolioTrend({ days, market = EMPTY_MARKET, start, recent, selected, reliable, onDay, covered, accountCount, benchmark }: {
  days: Day[];
  market?: Market;
  start: string;
  recent: Day[];
  selected: string;
  reliable: boolean;
  covered?: {days: Day[]; count: number} | null;
  accountCount?: number;
  benchmark: BenchmarkSettings;
  onDay: (day: string) => void;
}) {
  const [mode, setMode] = useState<'value' | 'growth' | 'twr'>('value');
  const [flows, setFlows] = useState(false);
  const [showPartial, setShowPartial] = useState(true);
  const fillId = 'pf-overview-fill-' + useId();
  const moneyChart = mode === 'value';
  const comparisonDays = covered?.days ?? days;
  const comparison = useMemo(() => benchmarkComparison(comparisonDays, market, start, benchmark.matchFlows, benchmark.amount),
    [comparisonDays, market, start, benchmark.matchFlows, benchmark.amount]);
  const paired = new Map(comparison.points.map(point => [point.date, point]));
  const scope = covered ? covered.count + (accountCount ? ' из ' + accountCount : '') + ' счетов' : undefined;
  const returnLabel = scope ? 'Доходность · ' + scope : 'Доходность портфеля';
  const twrLabel = scope ? 'TWR · ' + scope : 'TWR портфеля';
  const indexName = mode !== 'twr' && benchmark.matchFlows ? 'MCFTR с теми же потоками' : 'MCFTR';
  const indexColor = 'var(--color-chart-ref-line)';
  const flowsColor = 'var(--color-chart-line-3)';
  const parts = partialChartSeries(days);
  const indicative = indicativeSeries(days);
  let cashFlows = 0;
  const points = days.map((day, index) => {
    cashFlows += netFlow(day);
    const stats = paired.get(day.date);
    return {date: day.date, nav: day.nav, indicative: indicative[index], ...parts[index],
      scopedNav: covered ? stats?.portfolioValue ?? null : null, portfolioReturn: stats?.portfolioReturn ?? null,
      index: (moneyChart ? stats?.indexValue : mode === 'growth' ? stats?.indexReturn : stats?.indexTwr) ?? null,
      cashGrowth: stats?.cashGrowth ?? null, twr: stats?.portfolioTwr ?? null, cashFlows};
  });
  const point = points.find(item => item.date === selected);
  const fullDates = points.filter(item => item.nav !== null).length;
  const hasIndicative = hasLine(points, 'indicative');
  const hasTwr = points.some(p => p.twr !== null);
  const partial = valuationKeys.filter(key => hasLine(points, key));
  const partialTwr = returnKeys.filter(key => hasLine(points, key));
  const showFlows = flows || (!fullDates && !partial.length && cashFlows !== 0);
  const plotKey = moneyChart ? 'nav' : mode === 'growth' ? 'portfolioReturn' : 'twr';
  const marker = point?.[plotKey];
  const longRange = points.length > 1 && Date.parse(selected) - Date.parse(points[0].date) > 366 * 86_400_000;
  const traces: {key: keyof typeof points[number]; label: string; color: string; dash?: string; estimated?: boolean}[] = [];
  if (moneyChart && hasIndicative) traces.push({
    key: 'indicative', label: 'Весь портфель · оценка по снимку', color: navColor, dash: '5 4', estimated: true,
  });
  const primaryName = moneyChart ? 'Весь портфель' : mode === 'growth' ? returnLabel : twrLabel;
  if (points.some(item => item[plotKey] !== null)) traces.push({key: plotKey, label: primaryName, color: navColor});
  if (moneyChart && covered && points.some(item => item.scopedNav !== null)) traces.push({
    key: 'scopedNav', label: 'Сопоставимые счета · ' + scope, color: navColor, dash: '7 4',
  });
  if ((mode !== 'twr' || hasTwr) && points.some(item => item.index !== null)) traces.push({
    key: 'index', label: indexName, color: indexColor,
  });
  if (moneyChart && showPartial) {
    for (const key of partial) traces.push({key, label: 'История по доступным оценкам', color: navColor, dash: '3 3', estimated: true});
  }
  if (moneyChart && showFlows) traces.push({key: 'cashFlows', label: 'Учтённые чистые пополнения', color: flowsColor, dash: '5 4'});
  if ((mode === 'growth' || (mode === 'twr' && hasTwr)) && points.some(item => item.cashGrowth !== null)) traces.push({
    key: 'cashGrowth', label: 'Денежный рынок', color: flowsColor, dash: '4 4',
  });
  if (mode === 'twr' && !hasTwr) {
    for (const key of partialTwr) traces.push({key, label: 'TWR оценённой части', color: partialColor, estimated: true});
  }
  const areaKey = hasLine(points, plotKey) ? plotKey : moneyChart && hasLine(points, 'scopedNav') ? 'scopedNav' : null;

  return <section className="pf-trend" aria-label="Динамика портфеля">
    <div className="pc-head pf-trend-head"><div className="pc-title">
      <h2 className="cd-section-title">{moneyChart ? 'Стоимость портфеля' : mode === 'growth' ? 'Рост стоимости' : 'Доходность TWR'}</h2>
    </div></div>
    <div className="pf-trend-controls">
      <div className="pf-chart-mode" aria-label="Что показать на графике">
        <button type="button" aria-pressed={moneyChart} onClick={() => setMode('value')}>Стоимость, ₽</button>
        <button type="button" aria-pressed={mode === 'growth'} onClick={() => setMode('growth')}>Рост, %</button>
        <button type="button" aria-pressed={mode === 'twr'} onClick={() => setMode('twr')}>TWR</button>
      </div>
      {moneyChart && <div className="pf-chart-actions">
        {partial.length > 0 && <button className="pf-text-button pf-chart-flows" type="button" aria-pressed={showPartial}
          onClick={() => setShowPartial(!showPartial)}>Частичные оценки</button>}
        <button className="pf-text-button pf-chart-flows" type="button" aria-pressed={showFlows}
          disabled={!fullDates && !partial.length && cashFlows !== 0} onClick={() => setFlows(!flows)}>Пополнения</button>
      </div>}
    </div>
    <div className="pf-chart-legend">
      {Array.from(new Map(traces.map(trace => [trace.label, trace])).values()).map(trace =>
        <span key={trace.label}><i style={{borderTopColor: trace.color, borderTopStyle: trace.dash ? 'dashed' : 'solid'}} /> {trace.label}</span>)}
    </div>
    {mode === 'twr' && !hasTwr && partialTwr.length > 0 && <p className="pf-footnote">
      TWR оценённой части считается отдельно для каждого сопоставимого участка.</p>}
    <div className={traces.length ? 'pf-plot' : 'pf-empty-small'}>
      {traces.length ? <ResponsiveContainer width="100%" height="100%">
        <ComposedChart key={mode} data={points} margin={{ left: 0, right: 12, top: 10, bottom: 1 }}
          onClick={state => { if (typeof state?.activeLabel === 'string') onDay(state.activeLabel); }}>
          <defs><linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={navColor} stopOpacity={.15} />
            <stop offset="100%" stopColor={navColor} stopOpacity={.01} />
          </linearGradient></defs>
          <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />
          <XAxis dataKey="date" tickFormatter={longRange ? (date: string) => monthYear.format(new Date(date)) : shortDate} minTickGap={44} tickMargin={7}
            tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-chart-axis)' }}
            padding={{ left: 5, right: 5 }} />
          <YAxis width={67} tickLine={false} axisLine={false} tickCount={5} domain={['auto', 'auto']}
            tickFormatter={value => moneyChart ? compact.format(Number(value)) : percent(Number(value))}
            tick={{ fontSize: 11, fill: 'var(--color-chart-axis)' }} />
          <Tooltip content={props => <BenchmarkHover {...props} mode={mode}
            point={props.label ? paired.get(String(props.label)) : undefined} />}
            cursor={{ stroke: 'var(--color-chart-axis)', strokeDasharray: '3 3' }} />
          {areaKey && <Area dataKey={areaKey} baseValue="dataMin" stroke="none" tooltipType="none"
            fill={'url(#' + fillId + ')'} fillOpacity={1} activeDot={false} legendType="none" isAnimationActive={false} />}
          {traces.map(trace => <Line key={trace.key} dataKey={trace.key} name={trace.label}
            type={trace.key === 'cashFlows' ? 'stepAfter' : 'linear'} stroke={trace.color} strokeDasharray={trace.dash}
            strokeWidth={trace.key === 'cashFlows' ? 1 : 2}
            dot={trace.estimated || trace.key === 'cashFlows' ? false : isolatedDot(points, trace.key, trace.color)}
            isAnimationActive={false} />)}
          {point && <ReferenceLine x={selected} stroke="var(--color-chart-axis)" strokeDasharray="3 4" />}
          {marker != null && <ReferenceDot x={selected} y={marker} r={3.5} fill={navColor}
            stroke="var(--color-chart-dot-stroke)" />}
        </ComposedChart>
      </ResponsiveContainer> : <div className="pf-empty">За этот период данных для графика пока недостаточно.</div>}
    </div>
    <BenchmarkSummary point={paired.get(selected)} start={start} end={selected} scope={scope} settings={benchmark}
      manual={comparison.manual} indexCapital={comparison.indexCapital} hasQuotes={comparison.hasQuotes} twr={mode === 'twr'} />
    {moneyChart && fullDates < points.length && <details className="pf-chart-coverage">
      <summary>Покрытие истории · полная оценка на {fullDates} из {points.length} дат</summary>
      <p className="pf-footnote">Сплошная линия и отдельные точки показывают оценку всех выбранных счетов.
        {hasIndicative && ' Линия оценки по снимку использует цены брокера в пределах семи дней.'}
        {' '}Короткий пунктир показывает доступную часть. Разрывы отмечают даты без сопоставимой оценки.</p>
    </details>}
    {recent.some(item => item.pnl !== null) && <div className="pf-day-history">
      <div className="pf-day-history-head"><span>Результат по дням<span className="pf-desktop-unit">, ₽</span>
        <span className="pf-mobile-unit">, тыс. ₽</span></span>
        <span>{shortDate(recent[0].date)} – {shortDate(recent[recent.length - 1].date)}</span></div>
      <div className="pf-day-strip" aria-label="Выбрать день по результату">
        {recent.map(item => {
          const value = reliable ? item.pnl : null;
          const sign = tone(value);
          return <button key={item.date} type="button" aria-pressed={selected === item.date}
            aria-label={dateLabel(item.date) + ' · ' + (value === null ? 'нет оценки' : signedRub(value))}
            onClick={() => onDay(item.date)}>
            <span className="pf-day-caption">{dayName.format(new Date(item.date))} <b>{Number(item.date.slice(-2))}</b></span>
            <span className={'pf-day-result ' + sign}>{value === null ? '—' :
              (value > 0 ? '+' : '') + compact.format(value)}</span>
            <span className={'pf-day-result pf-day-result-mobile ' + sign}>{value === null ? '—' :
              (value > 0 ? '+' : '') + thousands.format(value / 1000)}</span>
          </button>;
        })}
      </div>
    </div>}
  </section>;
}

export function DailyStatement({ snapshot, cash, day, reliable, onOperations }: {
  snapshot?: Day;
  cash: number | null;
  day: string;
  reliable: boolean;
  onOperations: () => void;
}) {
  const flows = snapshot?.flows;
  const pnl = reliable ? snapshot?.pnl ?? null : null;
  const payout = flows ? flows.dividend + flows.coupon + flows.interest : 0;
  const securities = pnl !== null && flows ? Math.round((pnl - payout + flows.tax + flows.fee) * 100) / 100 : null;
  const earnings = [
    { label: 'Результат по бумагам', value: securities },
    { label: 'Дивиденды, купоны и проценты', value: flows ? payout : null },
    { label: 'Налоги', value: flows ? -flows.tax : null },
    { label: 'Комиссии', value: flows ? -flows.fee : null },
  ];
  return <aside className="ca pf-statement" aria-label="Разбор выбранного дня">
    <section className="ca-card" aria-live="polite">
      <h2 className="ca-kicker">Результат дня <small>{shortDate(day)}</small></h2>
      <dl className="ca-ledger pf-ledger">
        {earnings.map(item => <div key={item.label}>
          <dt>{item.label}</dt>
          <dd className={item.value === 0 || item.value === null ? 'pf-muted' : tone(item.value)}>{signedRub(item.value)}</dd>
        </div>)}
        <div className="ca-ledger-total"><dt>Итого</dt><dd className={tone(pnl)}>{signedRub(pnl)}</dd></div>
      </dl>
      <details>
        <summary>Сверить итог</summary>
        <dl className="ca-ledger pf-ledger pf-reconciliation">
          <div><dt>Стоимость на начало</dt><dd>{rub(reliable ? snapshot?.previousNav ?? null : null)}</dd></div>
          <div><dt>Внешние потоки</dt><dd>{flows && snapshot ? signedRub(flows.deposit - flows.withdraw + snapshot.securitiesIn - snapshot.securitiesOut) : '—'}</dd></div>
          <div><dt>Результат дня</dt><dd>{signedRub(pnl)}</dd></div>
          <div><dt>Стоимость на конец</dt><dd>{rub(reliable ? snapshot?.nav ?? null : null)}</dd></div>
        </dl>
      </details>
    </section>
    <section className="ca-card">
      <h2 className="ca-kicker">Движение денег</h2>
      <dl className="ca-ledger pf-ledger">
        <div><dt>Пополнения</dt><dd>{signedRub(flows?.deposit ?? null)}</dd></div>
        <div><dt>Выводы</dt><dd>{signedRub(flows ? -flows.withdraw : null)}</dd></div>
        {!!snapshot?.securitiesIn && <div><dt>Ввод бумаг</dt><dd>{signedRub(snapshot.securitiesIn)}</dd></div>}
        {!!snapshot?.securitiesOut && <div><dt>Вывод бумаг</dt><dd>{signedRub(-snapshot.securitiesOut)}</dd></div>}
        <div><dt>Деньги на конец дня</dt><dd>{rub(cash)}</dd></div>
      </dl>
      <button type="button" className="ca-link pf-inline-button" onClick={onOperations}>
        Операции за день <span aria-hidden="true">→</span>
      </button>
    </section>
  </aside>;
}
