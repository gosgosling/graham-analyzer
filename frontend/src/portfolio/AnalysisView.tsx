import { useId, useMemo, useState } from 'react';
import { Area, Bar, BarChart, Pie, PieChart, CartesianGrid, Cell, ComposedChart, Line, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dateLabel, percent, rub, shortDate, signedRub, tone } from './format';
import { coverage as amountCoverage, investmentRows, type InvestmentRow } from './investmentRows';
import { SalePanel } from './SalePanel';
import { benchmarkComparison, indicativeSeries, monthlyReturns, partialChartSeries } from './analysisSeries';
import { BenchmarkHover, BenchmarkSummary, type BenchmarkSettings } from './BenchmarkComparison';
import { hasLine, isolatedDot, valuationKeys } from './historyChart';
import { taxReserve } from './taxReserve';
import { money, periodMetrics } from './period';
import { allocationLabel } from './instrumentLabels';
import { amountInRubles } from './currency';
import type { ComparablePerformance, performanceForCoveredAccounts } from './accounts';
import type { Day, Holding, Import, Market } from './ledger';

type Props={view:string; days:Day[]; market:Market; start:string; day:string; accounts:Import[]; positions:Holding[];
  nav:number|null; cash:number|null; reliable:boolean; covered: ReturnType<typeof performanceForCoveredAccounts>;
  recentCoverage: ComparablePerformance | null; recentCoverageLabel: string; benchmark: BenchmarkSettings};
type Metric=[string,string,string];
function Metrics({items}:{items:Metric[]}) {
  return <dl className="ca-ledger pf-ledger">{items.map(([name,value,formula])=><div key={name}><dt><details><summary>{name}</summary><small>{formula}</small></details></dt><dd>{value}</dd></div>)}</dl>;
}
const displayLimit = 8;
const chartColors = ['var(--color-chart-line-1)', 'var(--color-chart-ref-line)', 'var(--color-chart-line-3)',
  'var(--color-success-text)', '#b893ce', '#719abb', '#cd8c79', '#9c9b76'];

function Distribution({items, nav, colors, signed, format = rub}: {
  items: [string, number | null][]; nav?: number | null; format?: (value: number | null) => string;
  colors?: Map<string, string>; signed?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const max = nav && nav > 0 ? nav : Math.max(1e-8, ...items.map(([, value]) => Math.abs(value ?? 0)));
  const visible = expanded ? items : items.slice(0, displayLimit);
  if (!items.length) return <p className="pf-footnote">За выбранный период данных нет.</p>;
  return <>
    <ul className="pf-bars pf-distribution">
      {visible.map(([name, value]) => <li key={name}>
        <div><span title={name}>{colors?.has(name) && <i className="pf-distribution-key"
          style={{backgroundColor: colors.get(name)}} />}{name}</span><strong className={signed ? tone(value) : undefined}>
          {format(value)} {nav != null && nav > 0 && value !== null && <small> · {percent(value / nav)}</small>}
        </strong></div>
        {value !== null && <div className="pf-bar" title={name + ' · ' + format(value)}>
          <i style={{width: Math.min(100, Math.abs(value) / max * 100) + '%',
            background: value < 0 ? 'var(--color-error-text)' : undefined}} />
        </div>}
      </li>)}
    </ul>
    {items.length > displayLimit && <button className="pf-text-button pf-show-more" type="button" aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? 'Свернуть список' : `Показать ещё ${items.length - displayLimit}`}</button>}
  </>;
}

const compactCurrency = new Intl.NumberFormat('ru-RU', {notation: 'compact', maximumFractionDigits: 1});
const monthName = new Intl.DateTimeFormat('ru-RU', {month: 'short', year: '2-digit', timeZone: 'UTC'});
const periodLabel = (key: string) => /^\d{4}-\d{2}$/.test(key) ? monthName.format(new Date(key + '-01')) : key;

function PayoutChart({ values, byAsset }: {
  values: { label: string; dividend: number; coupon: number }[]; byAsset: boolean;
}) {
  if (!values.some(row => row.dividend || row.coupon)) return <p className="pf-footnote">За выбранный период выплат нет.</p>;
  return <>
    <div className="pf-chart-legend">
      <span><i /> Дивиденды</span><span className="pf-coupon-key"><i /> Купоны</span>
    </div>
    <div className="pf-plot pf-card-plot" role="img" aria-label="График выплат">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={values} margin={{top: 10, right: 4, bottom: 4, left: 0}}>
          <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />
          <XAxis dataKey="label" tickFormatter={byAsset ? undefined : periodLabel} minTickGap={18} tick={{fontSize: 11}} />
          <YAxis width={53} tickFormatter={value => compactCurrency.format(Number(value))} tick={{fontSize: 11}} />
          <Tooltip labelFormatter={value => byAsset ? String(value) : periodLabel(String(value))}
            formatter={value => rub(typeof value === 'number' ? value : null)} />
          <Bar dataKey="dividend" name="Дивиденды" stackId="income" fill="var(--color-chart-line-1)" isAnimationActive={false} />
          <Bar dataKey="coupon" name="Купоны" stackId="income" fill="var(--color-chart-line-3)" isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  </>;
}

function SaleScenarios({ rows }: { rows: InvestmentRow[] }) {
  const available = rows.filter(row => row.holding && row.holding.quantity > 0 && row.r.lots.some(lot => lot.left > 0));
  const [ticker, setTicker] = useState('');
  const selected = available.find(row => row.ticker === ticker) ?? available[0];
  if (!selected) return null;
  return <details className="pf-extra pf-sale-scenarios">
    <summary>Сценарий продажи и сроки владения</summary>
    <div className="pf-range-controls">
      <label>Бумага <select value={selected.ticker} onChange={event => setTicker(event.target.value)}>
        {available.map(row => <option key={row.ticker} value={row.ticker}>{row.instrument?.name ?? row.ticker}</option>)}
      </select></label>
    </div>
    <SalePanel key={selected.ticker} row={selected} />
  </details>;
}

export function AnalysisView({view,days,market,start,day,accounts,positions,nav,cash,reliable,covered,recentCoverage,recentCoverageLabel,benchmark}:Props) {
  const metrics=useMemo(()=>periodMetrics(days),[days]);
  const {rows}=useMemo(()=>investmentRows(accounts,market,day,positions,start),[accounts,market,day,positions,start]);
  const [dimension,setDimension]=useState('ticker');
  const [deduction,setDeduction]=useState('');
  const [confirmed,setConfirmed]=useState('');
  const [statement,setStatement]=useState('');
  const [incomeGroup,setIncomeGroup]=useState('month');
  const [chart,setChart]=useState<'capital' | 'growth' | 'profit' | 'twr' | 'monthly'>('capital');
  const [rank,setRank]=useState('profit');
  const fillId = 'pf-returns-fill-' + useId();
  const flows=days.flatMap(d=>d.operations);
  const interest = days.reduce((sum, day) => sum + day.flows.interest, 0);
  const fees=days.reduce((s,d)=>s+d.flows.fee,0);
  const tax=days.reduce((s,d)=>s+d.flows.tax,0);
  const gross=days.reduce((s,d)=>s+d.flows.dividend+d.flows.coupon,0);
  const divTax=flows.filter(o=>o.type==='tax' && /DIVIDEND|COUPON|^BOND_TAX/.test(o.code))
    .reduce((sum, op) => sum + (amountInRubles(op, market.fx) ?? 0), 0);
  const balance=rows.some(r=>r.realized===null) ? null : rows.reduce((s,r)=>s+(r.realized??0),0);
  const change=rows.some(r=>r.total===null) ? null : rows.reduce((s,r)=>s+(r.total??0)-(r.realized??0)-r.payouts+r.fees+r.taxes,0);
  const other = reliable && metrics.profit !== null && balance !== null && change !== null ?
    metrics.profit - (balance + change + gross + interest - fees - tax) : null;
  if(view==='overview') return <section className="pf-panel pf-review-card"><h2>Сверка прибыли за период</h2><Metrics items={[
    ['Начальная стоимость',rub(reliable?metrics.opening:null),'Оценка на закрытие дня перед началом периода.'],
    ['Конечная стоимость',rub(reliable?metrics.closing:null),'Стоимость всех учтённых активов и денежных остатков по дневным оценкам.'],
    ['Чистые внешние потоки',signedRub(metrics.net),'Пополнения и ввод бумаг за вычетом выводов.'],
    ['Экономическая прибыль',signedRub(reliable?metrics.profit:null),'Конечная стоимость − начальная стоимость − чистые внешние потоки.'],
    ['Результат продаж',signedRub(balance),'Выручка за вычетом стоимости списанных партий FIFO до комиссий.'],
    ['Изменение переоценки',signedRub(change),'Нереализованный результат на конец минус результат на начало.'],
    ['Дивиденды и купоны',rub(gross),'Сумма зачислений за период, до отдельных налоговых списаний.'],
    ['Проценты',rub(interest),'Прочие процентные зачисления на счёт.'],
    ['Комиссии',rub(fees),'Комиссии за период за вычетом возвратов.'],['Удержанные налоги',rub(tax),'Все налоговые списания за вычетом возвратов.'],
    ...(other !== null && Math.abs(other) >= .01 ? [[
      'Прочие корректировки',signedRub(other),'Разница между результатом по стоимости портфеля и суммой рассчитанных компонентов.',
    ] as Metric] : []),
  ]}/></section>;

  if(view==='allocation') {
    const groups=new Map<string,number|null>();
    for(const p of positions) {
      const label = allocationLabel(dimension, p.ticker, p.instrument);
      if (p.value !== null && !p.stale) groups.set(label, (groups.get(label) ?? 0) + p.value);
      else if (!groups.has(label)) groups.set(label, null);
    }
    groups.set('Деньги · RUB',cash);
    const transit=days.at(-1)?.inTransit;
    if(transit) groups.set('Перевод в пути',transit);
    for(const a of accounts.filter(a=>a.asOf.slice(0,10)===day)) {
      for(const fx of a.broker.currencies ?? []) {
        const k='Деньги · '+fx.code;
        const prior=groups.get(k);
        groups.set(k,prior===null || fx.rubValue===null ? null : (prior??0)+fx.rubValue);
      }
    }
    const sorted = Array.from(groups).sort((a, b) => (b[1] ?? -Infinity) - (a[1] ?? -Infinity));
    const known = sorted.filter((item): item is [string, number] => item[1] !== null);
    const valued = known.reduce((sum, [, value]) => sum + value, 0);
    const missing = positions.filter(position => position.value === null || position.stale).length +
      (cash === null ? 1 : 0) + accounts.filter(account => account.asOf.slice(0, 10) === day)
        .flatMap(account => account.broker.currencies ?? []).filter(currency => currency.rubValue === null).length;
    const canUseTotal = nav !== null && nav > 0 && valued <= nav + 0.02 && known.every(([, value]) => value >= 0);
    const positive = known.filter(([, value]) => value > 0);
    const slices = positive.slice(0, displayLimit).map(([name, value]) => ({name, value}));
    if (positive.length > displayLimit) slices.push({
      name: 'Остальные', value: positive.slice(displayLimit).reduce((sum, [, value]) => sum + value, 0),
    });
    if (canUseTotal && nav - valued >= 0.02) slices.push({name: 'Не распределено', value: nav - valued});
    const denominator = canUseTotal ? nav : valued > 0 && known.every(([, value]) => value >= 0) ? valued : null;
    const colors = new Map(slices.map((item, index) => [item.name, item.name === 'Не распределено' ?
      'var(--color-chart-axis)' : chartColors[index % chartColors.length]]));
    return <section className="pf-panel pf-analysis-screen">
      <div className="pf-panel-head"><h2>Распределение капитала</h2>
        <label>Группировка <select value={dimension} onChange={event => setDimension(event.target.value)}>
          {Object.entries({ticker:'Бумаги',kind:'Классы',sector:'Отрасли',currency:'Валюты',issuer:'Эмитенты',country:'Страны'})
            .map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
      <div className="pf-insight-grid pf-allocation-grid">
        <section className="pf-insight-card">
          <h3>{canUseTotal ? 'Доли портфеля' : 'Доли оценённых активов'}</h3>
          {slices.length && denominator !== null ? <div className="pf-allocation-ring" role="img" aria-label="Диаграмма распределения капитала">
            <ResponsiveContainer width="100%" height="100%"><PieChart>
              <Pie data={slices} dataKey="value" nameKey="name" innerRadius="68%" outerRadius="92%" stroke="none" isAnimationActive={false}>
                {slices.map(item => <Cell key={item.name} fill={colors.get(item.name)} />)}
              </Pie>
              <Tooltip formatter={value => rub(typeof value === 'number' ? value : null)} />
            </PieChart></ResponsiveContainer>
            <div className="pf-ring-total"><strong>{rub(denominator)}</strong><small>{canUseTotal ? 'Стоимость портфеля' : 'Оценённые активы'}</small></div>
          </div> : <p className="pf-footnote">Для кольцевой диаграммы нужна положительная стоимость активов.</p>}
          {canUseTotal && nav - valued >= 0.02 && <p className="pf-footnote">Не распределено {rub(nav - valued)} · {percent((nav - valued) / nav)}.</p>}
          {missing > 0 && <p className="pf-footnote">Без полной котировки или остатка: {missing}.</p>}
        </section>
        <section className="pf-insight-card"><h3>Состав</h3><Distribution items={sorted} nav={denominator} colors={colors} /></section>
      </div>
    </section>;
  }
  if(view==='income') {
    const months=(+day.slice(0,4)- +start.slice(0,4))*12+ +day.slice(5,7)- +start.slice(5,7)+1;
    const cost=rows.some(r=>!r.r.complete)?null:rows.reduce((s,r)=>s+r.r.cost,0);
    const value=positions.some(p=>p.value===null||p.stale)?null:positions.reduce((s,p)=>s+(p.value??0),0);
    const groups = new Map<string, {label: string; dividend: number; coupon: number}>();
    if (incomeGroup !== 'asset') {
      for (const day of days) {
        const label = day.date.slice(0, incomeGroup === 'year' ? 4 : 7);
        groups.set(label, {label, dividend: 0, coupon: 0});
      }
    }
    for (const op of flows) {
      if (op.type !== 'dividend' && op.type !== 'coupon') continue;
      const label = incomeGroup === 'asset' ? op.ticker || 'Без привязки' : op.date.slice(0, incomeGroup === 'year' ? 4 : 7);
      const entry = groups.get(label) ?? {label, dividend: 0, coupon: 0};
      entry[op.type] += amountInRubles(op, market.fx) ?? 0;
      groups.set(label, entry);
    }
    const income = Array.from(groups.values());
    const perAsset = incomeGroup === 'asset';
    if (perAsset) income.sort((a,b) => b.dividend + b.coupon - a.dividend - a.coupon);
    const calendar=accounts.filter(a=>a.asOf.slice(0,10)===day).flatMap(a=>(a.calendar??[]).filter(e=>e.date>day && positions.some(p=>p.ticker===e.ticker)));
    const upcoming=Array.from(new Map(calendar.map(e=>[[e.ticker,e.date,e.kind].join('/'),e])).values()).sort((a,b)=>a.date.localeCompare(b.date));
    const latest = income.filter(row => row.dividend || row.coupon).slice().reverse();
    return <section className="pf-panel pf-analysis-screen">
      <div className="pf-panel-head"><h2>Фактические выплаты</h2></div>
      <div className="pf-insight-kpis">
        <div><span>За период</span><strong>{rub(gross)}</strong></div>
        <div><span>После учтённых налогов</span><strong>{rub(gross - divTax)}</strong></div>
        <div><span>Среднее за месяц</span><strong>{rub(gross / months)}</strong></div>
      </div>
      <div className="pf-insight-grid">
        <section className="pf-insight-card">
          <div className="pf-panel-head"><h3>История выплат</h3>
            <select aria-label="Группировка выплат" value={incomeGroup} onChange={event => setIncomeGroup(event.target.value)}>
              <option value="month">По месяцам</option><option value="year">По годам</option><option value="asset">По бумагам</option>
            </select>
          </div>
          <PayoutChart values={perAsset ? income.slice(0, 10) : income} byAsset={perAsset} />
          <details className="pf-extra"><summary>{perAsset ? 'Все бумаги' : 'Суммы за отдельные периоды'}</summary>
            <Distribution items={(perAsset ? income : latest).map(item =>
              [perAsset && market.instruments[item.label]?.name ? market.instruments[item.label].name + ' · ' + item.label :
                periodLabel(item.label), item.dividend + item.coupon])} />
          </details>
        </section>
        <section className="pf-insight-card"><h3>Календарь объявленных выплат</h3>
          {upcoming.length ? <Distribution items={upcoming.map(event =>
            [dateLabel(event.date) + ' · ' + event.ticker + ' · ' + (event.kind === 'coupon' ? 'купон' : 'дивиденд'), event.amount])}
            format={value => rub(value) + ' / шт.'} /> : <p className="pf-footnote">В импорте пока нет объявленных будущих выплат.</p>}
          <details className="pf-extra"><summary>Подробнее о выплатах</summary><Metrics items={[
            ['Дивиденды',rub(days.reduce((sum,row) => sum + row.flows.dividend,0)),'По операциям брокера.'],
            ['Купоны',rub(days.reduce((sum,row) => sum + row.flows.coupon,0)),'По операциям брокера.'],
            ['Выплаты к стоимости позиций',percent(value && value > 0 ? gross / value : null),'Выплаты за период / стоимость открытых бумаг на конец.'],
            ['Выплаты к себестоимости остатка',percent(cost && cost > 0 ? gross / cost : null),'Выплаты за период / себестоимость открытых бумаг на конец.'],
          ]}/></details>
        </section>
      </div>
    </section>;
  }
  if(view==='tax') {
    const annual=taxReserve(accounts, rows, market, day, Math.max(0,Number(deduction)), confirmed === '' ? undefined : Math.max(0,Number(confirmed)));
    const net=metrics.profit === null || annual.reserve === null ? null : money(metrics.profit-annual.reserve);
    const sales=rows.flatMap(r=>r.r.sales.filter(s=>s.date>=start));
    const base=rows.some(r=>!r.r.complete)||sales.some(s=>!s.valid)?null:sales.reduce((n,s)=>n+s.proceeds-s.cost-s.fees,0);
    return <section className="pf-panel"><h2>Налоговая сверка</h2>
    <p>Период с {dateLabel(start)} по {dateLabel(day)} · резерв с {dateLabel(annual.since)}</p>
    <Metrics items={[
      ['Удержанные налоги',rub(tax),'Все списания за выбранный период за вычетом возвратов. Уже входят в прибыль.'],
      ['Налоговый резерв',rub(annual.reserve),'Оценка НДФЛ с продаж с начала календарного года за вычетом подтверждённых удержаний.'],
      ['Чистая прибыль после налогов',signedRub(net),'Прибыль за выбранный период минус весь текущий резерв. При разных границах периодов это условная оценка.'],
    ]}/>
    <h3>Продажи с 1 января {day.slice(0,4)} года</h3>
    <Metrics items={[
      ['Сальдо продаж',signedRub(annual.result),'Прибыль и убытки по сделкам с учётом FIFO и связанных комиссий.'],
      ['База после льгот',rub(annual.base),'Положительное сальдо за вычетом указанной льготы.'],
      ['Расчётный НДФЛ',rub(annual.accrued),'13% до 2,4 млн ₽ включительно и 15% с превышения.'],
      ['Зачтено удержаний с продаж',rub(annual.withheld),'Только явно отмеченный НДФЛ с продаж или введённая вами сумма.'],
    ]}/>
    <div className="pf-connect">
      <label>Льготы и вычеты по продажам за год, ₽ <input type="number" min="0" step=".01" value={deduction} onChange={e=>setDeduction(e.target.value)}/></label>
      <label>Всего удержано с продаж за год, ₽ <input type="number" min="0" step=".01" placeholder="По операциям" value={confirmed} onChange={e=>setConfirmed(e.target.value)}/></label>
    </div>
    {annual.ambiguous && confirmed === '' && <p className="pf-notice">Есть удержания без точного назначения. Уточните сумму с продаж по отчёту брокера, иначе резерв может быть завышен.</p>}
    {annual.reserve === null && <p className="pf-notice">Резерв недоступен. Проверьте полноту FIFO, виды операций и счетов. Расчёт поддерживается с 2025 года.</p>}
    <p className="pf-footnote">Оценка для резидента РФ при полной истории обычных счетов. Предполагается одна группа обращающихся бумаг. Другие налоговые базы, ИИС, перенос убытков и льготы автоматически не учитываются. Дата продажи — дата сделки. Введённые суммы действуют до смены периода или вкладки.</p>
    <h3>За выбранный период</h3><Metrics items={[
      ['Результат продаж после связанных комиссий',signedRub(base),'Выручка − историческая стоимость FIFO − комиссии, привязанные к сделкам. До льгот и сальдирования.'],
      ['Доход от дивидендов и купонов',rub(gross),'Выплаты показаны отдельно от сделок.'],

      ['Без привязки к бумаге',rub(flows.filter(o=>o.type==='tax'&&!o.ticker)
        .reduce((sum, op) => sum + (amountInRubles(op, market.fx) ?? 0), 0)),'Общий налог остаётся на уровне счёта.'],
    ]}/><label>Удержано по отчёту брокера за те же счета и период, ₽ <input type="number" step=".01" value={statement} onChange={e=>setStatement(e.target.value)}/></label>
    {statement!=='' && <p>Операции минус отчёт: {signedRub(tax-Number(statement))}. При расхождении проверьте даты удержаний, возвраты и состав счетов.</p>}
    <p className="pf-footnote">Льготы, категории сальдирования и статус налогоплательщика требуют проверки.</p>
    <SaleScenarios rows={rows} />
    </section>;
  }
  const comparison = benchmarkComparison(covered?.days ?? days, market, start, benchmark.matchFlows, benchmark.amount);
  const paired = new Map(comparison.points.map(point => [point.date, point]));
  const indicative = indicativeSeries(days);
  const parts = partialChartSeries(days);
  const points = days.map((item, index) => {
    const point = paired.get(item.date);
    return {date: item.date, value: item.nav, ...parts[index], indicative: indicative[index],
      scopedValue: covered ? point?.portfolioValue ?? null : null, profit: point?.portfolioProfit ?? null,
      periodReturn: point?.portfolioReturn ?? null, twr: point?.portfolioTwr ?? null,
      index: (chart === 'capital' ? point?.indexValue : chart === 'growth' ? point?.indexReturn :
        chart === 'twr' ? point?.indexTwr : point?.indexProfit) ?? null};
  });
  const headline = covered?.metrics ?? metrics;
  const scope = covered ? `${covered.count} из ${accounts.length} счетов` : undefined;
  const coverage = scope && `Выбранный период · ${scope}`;
  const contributions = amountCoverage(rows.filter(row => row.inPeriod).map(row => row.total));
  const valuationNote = metrics.opening === null || metrics.closing === null ? 'Не хватает оценок на границах периода' :
    'В истории операций или оценок есть разрывы';
  const months = monthlyReturns(covered?.days ?? days);
  const ranked = rows.map(row => ({
    name: allocationLabel('ticker', row.ticker, row.instrument),
    value: rank === 'profit' ? row.total : row.periodRate,
  })).sort((a,b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  const partial = valuationKeys.filter(key => hasLine(points, key));
  const hasIndicative = hasLine(points, 'indicative');
  const percentChart = chart === 'growth' || chart === 'twr';
  const primaryKey = chart === 'growth' ? 'periodReturn' : chart === 'twr' ? 'twr' : chart === 'profit' ? 'profit' : 'value';
  const hoverMode = chart === 'capital' || chart === 'monthly' ? 'value' : chart;
  const showIndex = points.some(point => point.index !== null);
  const areaKey = hasLine(points, primaryKey) ? primaryKey : chart === 'capital' && hasLine(points, 'scopedValue') ? 'scopedValue' : null;
  const chartAvailable = chart === 'monthly' ? months.some(month => month.rate !== null) :
    showIndex || points.some(point => point[primaryKey] !== null) || (chart === 'capital' && (hasIndicative || partial.length > 0));

  return <section className="pf-panel pf-analysis-screen">
    <div className="pf-panel-head"><h2>Доходность инвестора и стратегии</h2></div>
    <div className="pf-insight-kpis">
      <div title="Прибыль к капиталу с учётом дат пополнений и выводов · Modified Dietz"><span>Доходность с учётом взносов</span>
        <strong>{percent(headline.capitalReturn, true)}</strong><small>{coverage || 'Выбранный период'}</small></div>
      <div title="Геометрическая цепочка дневных доходностей"><span>TWR за период</span><strong>{percent(headline.twr,true)}</strong>
        <small>{headline.twr === null ? valuationNote : coverage || 'Все выбранные счета'}</small></div>
      <div title="Датированные внешние денежные потоки и оценки на границах периода"><span>XIRR годовая</span><strong>{percent(headline.irr,true)}</strong>
        <small>{headline.irr === null ? headline.profit === null ? valuationNote : 'По этим потокам XIRR не определяется' :
          coverage || 'Все выбранные счета'}</small></div>
      <div title="Конечная стоимость за вычетом начальной стоимости и внешних потоков"><span>Прибыль за период</span>
        <strong>{signedRub(headline.profit)}</strong>
        <small>{headline.profit === null ? valuationNote : coverage || 'Все выбранные счета'}</small></div>
    </div>
    {headline.profit === null && contributions.known > 0 && <p className="pf-panel-hint">
      Рассчитанный вклад бумаг за период <strong>{signedRub(contributions.value)}</strong> · {contributions.known} из {contributions.count}.
    </p>}
    {recentCoverage && <p className="pf-panel-hint">Последний сопоставимый участок · {recentCoverageLabel} ·
      прибыль {signedRub(recentCoverage.profit)} · TWR {percent(recentCoverage.twr, true)}</p>}
    <div className="pf-insight-grid">
      <section className="pf-insight-card">
        <div className="pf-panel-head"><h3>Динамика</h3>
          <select aria-label="График портфеля" value={chart} onChange={event => setChart(event.target.value as typeof chart)}>
            <option value="capital">Капитал и индекс, ₽</option><option value="growth">Доходность с учётом взносов, %</option>
            <option value="profit">Накопленная прибыль</option>
            <option value="twr">TWR и индекс</option><option value="monthly">Доходность по месяцам</option>
          </select>
        </div>
        {chartAvailable ? <div className="pf-plot pf-card-plot" aria-label="График портфеля">
          <ResponsiveContainer width="100%" height="100%">{chart === 'monthly' ?
            <BarChart data={months}>
              <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />
              <XAxis dataKey="date" tickFormatter={periodLabel} minTickGap={28} tick={{fontSize: 11}} />
              <YAxis width={52} tickFormatter={value => percent(Number(value))} tick={{fontSize: 11}} />
              <Tooltip labelFormatter={value => periodLabel(String(value))} formatter={value => percent(Number(value),true)} />
              <ReferenceLine y={0} stroke="var(--color-chart-grid)" />
              <Bar name="Доходность с учётом взносов" dataKey="rate" isAnimationActive={false}>{months.map(month =>
                <Cell key={month.date} fill={(month.rate ?? 0) < 0 ? 'var(--color-error-text)' : 'var(--color-success-text)'}/>)}</Bar>
            </BarChart> :
            <ComposedChart data={points} margin={{top: 8, right: 6, bottom: 2, left: 0}}>
              <defs><linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={chartColors[0]} stopOpacity={.15} />
                <stop offset="100%" stopColor={chartColors[0]} stopOpacity={.01} />
              </linearGradient></defs>
              <CartesianGrid vertical={false} stroke="var(--color-chart-grid)" />
              <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={36} tick={{fontSize: 11}} />
              <YAxis width={57}
                tickFormatter={value => percentChart ? percent(Number(value)) : compactCurrency.format(Number(value))}
                tick={{fontSize: 11}} />
              <Tooltip content={props => <BenchmarkHover {...props} mode={hoverMode}
                point={props.label ? paired.get(String(props.label)) : undefined} />}
                cursor={{stroke: 'var(--color-chart-axis)', strokeDasharray: '3 3'}} />
              <Legend wrapperStyle={{fontSize: 12}} />
              {areaKey && <Area dataKey={areaKey} baseValue="dataMin" stroke="none" tooltipType="none" fill={`url(#${fillId})`}
                fillOpacity={1} activeDot={false} legendType="none" isAnimationActive={false} />}
              {points.some(point => point[primaryKey] !== null) && <Line name={chart === 'capital' ? 'Весь портфель' : scope ?
                `Портфель · ${scope}` : 'Портфель'} dataKey={primaryKey} stroke={chartColors[0]} strokeWidth={2}
                dot={isolatedDot(points, primaryKey, chartColors[0])} isAnimationActive={false} />}
              {showIndex && <Line name={chart !== 'twr' && benchmark.matchFlows ? 'MCFTR с теми же потоками' : 'MCFTR'} dataKey="index"
                stroke={chartColors[1]} strokeWidth={2} dot={isolatedDot(points, 'index', chartColors[1])} isAnimationActive={false} />}
              {chart === 'capital' && <>
                  {hasIndicative && <Line name="Весь портфель · оценка по снимку" dataKey="indicative" stroke={chartColors[0]}
                    strokeDasharray="5 4" strokeWidth={2} dot={false} isAnimationActive={false} />}
                  {covered && points.some(point => point.scopedValue !== null) && <Line name={`Сопоставимые счета · ${scope}`} dataKey="scopedValue"
                    stroke={chartColors[0]} strokeWidth={2} strokeDasharray="7 4" dot={false} isAnimationActive={false} />}
                  {partial.map((key, index) => <Line key={key} name="История по доступным оценкам" dataKey={key}
                    legendType={index ? 'none' : undefined} stroke={chartColors[0]}
                    strokeWidth={2} strokeDasharray="3 3" dot={false} isAnimationActive={false} />)}
                </>}
            </ComposedChart>}</ResponsiveContainer>
        </div> : <p className="pf-footnote">Для этого показателя не хватает дневных оценок за выбранный период.</p>}
        <BenchmarkSummary point={paired.get(day)} start={start} end={day} scope={scope} settings={benchmark}
          manual={comparison.manual} indexCapital={comparison.indexCapital} hasQuotes={comparison.hasQuotes} twr={chart === 'twr'} />
        {days.some(row => row.source === 'estimate') && <p className="pf-footnote">История включает оценки, восстановленные от снимка брокера.</p>}
        {chart === 'growth' && <p className="pf-footnote">Прибыль к капиталу с учётом дат пополнений и выводов.{coverage && ` ${coverage}.`}</p>}
        {chart === 'profit' && coverage && <p className="pf-footnote">{coverage}.</p>}
        {chart === 'capital' && hasIndicative && <p className="pf-footnote">Синий пунктир подставляет цену из снимка для бумаг без котировок в пределах семи дней.</p>}
        {chart === 'capital' && partial.length > 0 && <p className="pf-footnote">Короткий пунктир показывает историческую стоимость оценённой части портфеля.</p>}
        {chart === 'capital' && !hasIndicative && points.filter(point => point.value !== null).length < 2 &&
          <p className="pf-footnote">Полная стоимость известна на {points.filter(point => point.value !== null).length} из {points.length} дат.</p>}
      </section>
      <section className="pf-insight-card"><div className="pf-panel-head">
        <h3>Вклад бумаг</h3><select aria-label="Ранжирование бумаг" value={rank} onChange={event => setRank(event.target.value)}>
          <option value="profit">Прибыль, ₽</option><option value="rate">Доходность к вложениям, %</option>
        </select></div>
        <Distribution items={ranked.map(row => [row.name, row.value])} signed
          format={rank === 'profit' ? signedRub : value => percent(value,true)} />
      </section>
    </div>
  </section>;
}
