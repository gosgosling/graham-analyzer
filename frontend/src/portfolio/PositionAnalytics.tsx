import { Fragment, useEffect, useId, useMemo, useState } from 'react';
import Decimal from 'decimal.js';
import CompanyLogo from '../components/CompanyLogo';
import { cashAmount, dateLabel, percent, rub, signedRub, tone, units } from './format';
import { OPERATION_LABELS, type Holding, type Import, type Market } from './ledger';
import { TradeDetails } from './TradeDetails';
import { accountLedger, brokerValuation, snapshotPositions } from './accounts';
import { coverage, investmentRows, type InvestmentRow } from './investmentRows';
import { allocationLabel, isGovernmentBond, moneyFund, securityName } from './instrumentLabels';
import lqdtLogo from './logos/lqdt.webp';
import minfinLogo from './logos/minfin.webp';
import tmonLogo from './logos/tmon.webp';

const partLabels = {
  realized: 'Реализованная прибыль',
  change: 'Нереализованная прибыль',
  dividends: 'Дивиденды',
  coupons: 'Купоны',
  fees: 'Комиссии',
  taxes: 'Удержанные налоги',
} as const;

const partInfo = {
  realized: ['Выручка за вычетом исторической стоимости проданных партий до комиссий.', 'var(--pf-profit-realized)'],
  change: ['Разность между переоценкой остатка на конец и на начало периода.', 'var(--pf-profit-change)'],
  dividends: ['Зачисленные дивиденды до отдельных удержаний.', 'var(--pf-profit-payout)'],
  coupons: ['Купоны, зачисленные за период.', 'var(--pf-profit-payout)'],
  fees: ['Отнесённые к бумаге списания комиссии за вычетом возвратов.', 'var(--color-chart-axis)'],
  taxes: ['Отнесённые к бумаге налоговые списания за вычетом возвратов.', 'var(--color-chart-axis)'],
} as const;

type Part = { key: keyof typeof partLabels; label: string; value: number | null };
function profitParts(row: InvestmentRow): Part[] {
  const values = {
    realized: row.realized,
    change: row.change,
    dividends: row.dividends,
    coupons: row.coupons,
    fees: -row.fees,
    taxes: -row.taxes,
  };
  return (Object.keys(partLabels) as Part['key'][]).map(key => ({
    key,
    label: key === 'change' && row.start ? 'Изменение нереализованной прибыли' : partLabels[key],
    value: values[key],
  }));
}

function partColor(part: Part) {
  return part.value !== null && part.value < 0 ? 'var(--pf-profit-loss)' : partInfo[part.key][1];
}

function SaleTax({row}: {row: InvestmentRow}) {
  const sales = row.r.sales.filter(s => !row.start || s.date >= row.start);
  const hasSales = row.operations.some(op => op.type === 'sell' || op.type === 'redeem');
  if (!hasSales && row.withheldOnSales === null) return null;
  // A loss in one calendar year must not cancel a gain in another year.
  const years = new Map<string, Decimal>();
  for (const sale of sales) {
    const year = sale.date.slice(0,4);
    years.set(year, (years.get(year) ?? new Decimal(0)).plus(sale.proceeds).minus(sale.cost).minus(sale.fees));
  }
  const estimate = row.r.complete && sales.length && sales.every(s => s.valid)
    ? Array.from(years.values()).reduce((sum, gain) =>
      sum.plus(Decimal.max(gain,0).times('0.13').toDecimalPlaces(2)), new Decimal(0)).toNumber()
    : null;
  return <section className="pf-sale-tax" aria-label="НДФЛ с продаж бумаги">
    <Rows rows={[
      ['Удержано с продаж', row.withheldOnSales === null ? 'Нет разбивки' : signedRub(-row.withheldOnSales)],
      ...(hasSales ? [['НДФЛ с продаж · оценка 13%', signedRub(estimate === null ? null : -estimate)] as [string,string]] : []),
    ]}/>
    {hasSales && <details>
      <summary>Как рассчитан налог с продаж</summary>
      <p>{estimate === null ? 'Для оценки не хватает данных о сделках.' :
        'Берём положительный результат продаж этой бумаги после связанных комиссий отдельно за каждый календарный год в выбранном периоде. Льготы, повышенная ставка и другие бумаги здесь не учитываются.'}</p>
      {row.withheldOnSales === null && <p>В операциях нет отдельной суммы удержания с продаж этой бумаги. Это не означает, что налог равен нулю.</p>}
      <p>Подтверждённые списания уже входят в удержанные налоги. Оценка не уменьшает чистую прибыль. Общий резерв смотрите на вкладке «Налоги» портфеля.</p>
    </details>}
  </section>;
}

function Breakdown({ parts, total, period, row }: { parts: Part[]; total: number | null; period: string; row: InvestmentRow }) {
  const [diverging, setDiverging] = useState(false);
  const known = parts.filter(part => part.key !== 'coupons' || part.value !== 0);
  const scale = Math.max(1e-12, ...known.map(p => Math.abs(p.value ?? 0)));
  return <>
    <div className="pf-breakdown-head">
      <span>Структура прибыли · {period}</span>
      {known.some(part => (part.value ?? 0) < 0) &&
        <button type="button" className="pf-text-button" aria-pressed={diverging}
          onClick={() => setDiverging(!diverging)}>{diverging ? 'По модулю' : 'Шкала со знаком'}</button>}
    </div>
    <dl className="pf-components" aria-label="Длина полосы пропорциональна сумме по модулю">
      {known.map(part => {
        const {key, label, value} = part;
        const width = Math.abs(value ?? 0) / scale * (diverging ? 50 : 100);
        const left = diverging ? 50 - ((value ?? 0) < 0 ? width : 0) : 0;
        return <div key={key}>
          <dt><details><summary>{label}</summary><small>{partInfo[key][0]}</small></details></dt>
          <dd className={tone(value)}>{signedRub(value)}</dd>
          {value !== null && <span className={'pf-component-track' + (diverging ? ' pf-diverging' : '')} aria-hidden="true">
            <i style={{width: width + '%', marginInlineStart: left + '%', background: partColor(part)}} />
          </span>}
        </div>;
      })}
    </dl>
    <SaleTax row={row} />
    <div className="pf-profit-line"><b>Чистая прибыль</b><strong className={'pf-result ' + tone(total)}>{signedRub(total)}</strong></div>
  </>;
}

function Rows({ rows }: { rows: [string, string][] }) {
  return <dl className="ca-ledger pf-ledger">{rows.map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

const columns = { quantity:'Количество', price:'Цена', average:'Средняя цена', cost:'Себестоимость', value:'Стоимость',
  weight:'Вес', profit:'Прибыль', rate:'К вложениям, %', irr:'XIRR', payouts:'Выплаты' };
type Column = keyof typeof columns;
function cell(row: InvestmentRow,key:Column,nav:number|null) {
  const qty=row.holding?.quantity ?? 0;
  const value=row.holding ? row.holding.value : 0;
  switch(key) {
    case 'quantity':return qty;
    case 'price':return row.quote;
    case 'average':return qty && row.invested !== null ? row.invested/qty : null;
    case 'cost':return row.holding ? row.invested : row.r.complete ? row.soldCost : null;
    case 'value':return value;
    case 'weight':return nav && value !== null ? value/nav : null;
    case 'profit':return row.total;
    case 'irr':return row.returnRate;
    case 'rate':return row.periodRate;
    case 'payouts':return row.payouts;
  }
}
type Group = { id: string; label: string; rows: InvestmentRow[] };
type Scope = 'open' | 'closed';

interface PositionProps {
  accounts: Import[];
  market: Market;
  day: string;
  positions: Holding[];
  start?: string;
  nav?: number | null;
  scope: Scope;
  period: string;
  onScope: (scope: Scope) => void;
}

export function PositionAnalytics({
  accounts, market, day, positions, start, nav = null, scope, period, onScope,
}: PositionProps) {
  const [compact, setCompact] = useState(() => window.matchMedia?.('(max-width: 760px)').matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.('(max-width: 760px)');
    if (!media) return;
    const update = () => setCompact(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [chosen, setExpanded] = useState<string | null | undefined>(undefined);
  const panelId = useId();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('none');
  const [sector, setSector] = useState('all');
  const [sort, setSort] = useState<Column>('value');
  const [descending, setDescending] = useState(true);
  const [table, setTable] = useState(false);
  const [shown, setShown] = useState<Column[]>(['quantity', 'price', 'cost', 'value', 'profit', 'rate', 'payouts']);
  const summary = useMemo(() => investmentRows(accounts, market, day, positions, start),
    [accounts, market, day, positions, start]);
  const groups = useMemo<Group[]>(() => {
    if (group === 'account') return accounts.map(account => {
      const ledger = accountLedger([account], market, day);
      const holdings = snapshotPositions([account], market, day, ledger.positions);
      return {
        label: account.account.name + ' · ' + account.account.id.slice(-4),
        id: account.account.id,
        rows: investmentRows([account], market, day, holdings, start).rows,
      };
    });
    const dimensions = new Map<string, InvestmentRow[]>();
    for (const row of summary.rows) {
      const dimension = group === 'sector' ? allocationLabel('sector', row.ticker, row.instrument) :
        group === 'class' ? row.instrument?.kind : group === 'currency' ? row.instrument?.currency : 'Все активы';
      const label = dimension || 'Нет данных';
      const rows = dimensions.get(label) ?? [];
      rows.push(row);
      dimensions.set(label, rows);
    }
    return Array.from(dimensions, ([label, rows]) => ({label, id: label, rows}));
  }, [accounts, market, day, start, summary, group]);

  const filter = query.trim().toLocaleLowerCase('ru');
  const filtered = groups.map(group => ({
    ...group,
    rows: group.rows.filter(row => (scope === 'closed' ? row.closed : !!row.holding?.quantity) &&
      (sector === 'all' || sector === allocationLabel('sector', row.ticker, row.instrument)) &&
      (allocationLabel('ticker', row.ticker, row.instrument) + ' ' + row.ticker).toLocaleLowerCase('ru').includes(filter))
      .sort((a, b) => {
        const left = scope === 'closed' && sort === 'value' ? a.proceeds : cell(a, sort, nav);
        const right = scope === 'closed' && sort === 'value' ? b.proceeds : cell(b, sort, nav);
        if (left === null) return right === null ? 0 : 1;
        if (right === null) return -1;
        return (descending ? -1 : 1) * (left - right) || a.ticker.localeCompare(b.ticker);
      }),
  })).filter(group => group.rows.length);

  const items = filtered.flatMap(group => group.rows.map(row => ({row, id: group.id + '/' + row.ticker})));
  const selection = chosen === undefined && !compact && scope === 'open' ? items[0] : items.find(item => item.id === chosen);
  const expanded = selection?.id;

  const closedRows = summary.rows.filter(row => row.closed);
  const profitRows = scope === 'closed' ? closedRows : summary.rows.filter(row => row.inPeriod);
  const result = coverage(profitRows.map(row => row.total));
  const closedProceeds = closedRows.reduce((sum, row) => sum + row.proceeds, 0);
  const brokerValue = brokerValuation(accounts, day).securities;
  const calculatedValue = summary.value;
  const value = brokerValue ?? calculatedValue.value;
  const partialValue = brokerValue === null && calculatedValue.known < calculatedValue.count;
  const partialProfit = result.known < result.count;
  const invested = coverage(summary.rows.filter(row => row.holding?.quantity).map(row => row.invested));
  const scopes = [['open', 'Открытые позиции'], ['closed', 'История закрытых позиций']] as const;

  function selectSort(next: Column) {
    setDescending(sort === next ? !descending : true);
    setSort(next);
  }

  const inline = compact && !table;
  const panel = selection && (
    <aside className="pf-invest-detail" id={panelId} aria-label="Карточка бумаги">
      <div className="pf-selected-heading">
        <div><h3>{securityName(selection.row.ticker, selection.row.instrument)}</h3>
          <span>{moneyFund(selection.row.ticker) ?? selection.row.ticker} · {selection.row.closed ?
            'Закрыта ' + dateLabel(selection.row.closed) : units(selection.row.holding?.quantity ?? 0) + ' шт.'}</span>
        </div>
        <button type="button" className="pf-text-button" aria-label="Закрыть карточку бумаги"
          onClick={() => setExpanded(null)}>×</button>
      </div>
      <Details key={selection.id} row={selection.row} period={period} />
    </aside>
  );

  return <section className="pf-analysis" aria-label="Аналитика инвестиций">
    <div className="pf-analysis-heading">
      <div>
        <h2>Аналитика инвестиций</h2>
      </div>
      <details className="pf-asset-settings">
        <summary>Настроить вид</summary>
        <div className="pf-range-controls">
          <label>Представление <select value={table ? 'table' : 'cards'} onChange={event => setTable(event.target.value === 'table')}>
            <option value="cards">Классический список</option><option value="table">Таблица</option>
          </select></label>
          <label>Группировка <select value={group} onChange={event => setGroup(event.target.value)}>
            <option value="none">Без группировки</option><option value="account">Счёт</option><option value="class">Класс</option>
            <option value="sector">Отрасль</option><option value="currency">Валюта</option>
          </select></label>
          <label>Отрасль <select value={sector} onChange={event => setSector(event.target.value)}>
            <option value="all">Все отрасли</option>
            {Array.from(new Set(summary.rows.map(row => allocationLabel('sector', row.ticker, row.instrument)))).sort().map(value =>
              <option key={value}>{value}</option>)}
          </select></label>
          <label>Сортировка <select value={sort} onChange={event => selectSort(event.target.value as Column)}>
            {(Object.keys(columns) as Column[]).map(key => <option key={key} value={key}>{columns[key]}</option>)}
          </select></label>
          <button type="button" className="pf-text-button" onClick={() => setDescending(!descending)}>
            {descending ? 'По убыванию' : 'По возрастанию'}
          </button>
        </div>
        {table && <fieldset className="pf-inline-filters"><legend>Столбцы</legend>
          {(Object.keys(columns) as Column[]).map(key => <label key={key}>
            <input type="checkbox" checked={shown.includes(key)} onChange={event =>
              setShown(event.target.checked ? [...shown, key] : shown.filter(column => column !== key))} />{columns[key]}
          </label>)}
        </fieldset>}
      </details>
    </div>
    <div className="pf-invest-summary">
      <div>
        <span>{scope === 'closed' ? 'Выручка от продаж и погашений' :
          partialValue ? 'Стоимость оценённых позиций' : 'Стоимость позиций'}</span>
        <strong>{rub(scope === 'open' ? value : closedProceeds)}</strong>
        <small>{scope === 'closed' ? period : brokerValue !== null ? 'По снимку брокера · ' + dateLabel(day) :
          partialValue ? `Оценено ${calculatedValue.known} из ${calculatedValue.count} · ${dateLabel(day)}` : 'На ' + dateLabel(day)}</small>
      </div>
      {scope === 'open' && <div>
        <span>{invested.known < invested.count ? 'Вложено по известным остаткам' : 'Вложено'}</span>
        <strong>{rub(invested.value)}</strong>
        <small>В открытые позиции{invested.known < invested.count && ` · учтено ${invested.known} из ${invested.count}`}</small>
      </div>}
      <div title="Результат по бумагам с учётом выплат, комиссий и налогов, отнесённых к этим бумагам">
        <span>{partialProfit ? 'Прибыль по рассчитанным бумагам' :
          scope === 'open' ? 'Прибыль по бумагам' : 'Прибыль закрытых позиций'}</span>
        <strong className={tone(result.value)}>{signedRub(result.value)}</strong>
        <small>{period}{partialProfit && ` · рассчитано ${result.known} из ${result.count}`}</small>
      </div>
    </div>
    {(partialValue || partialProfit) && <details className="pf-valuation-detail">
      <summary>Каких данных не хватает</summary>
      {partialValue && <p>Без актуальной оценки: {positions.filter(position => position.value === null || position.stale)
        .map(position => position.ticker).join(', ')}.</p>}
      {partialProfit && <p>Не удалось рассчитать прибыль: {profitRows.filter(row => row.total === null)
        .map(row => row.ticker + ' (' + (!row.r.complete ? 'себестоимость' : row.openingGain === null ? 'оценка на начало периода' : 'оценка на конец периода') + ')').join(', ')}.</p>}
    </details>}
    {scope === 'open' && !!summary.accountCharges && <p className="pf-footnote">
      Комиссии и налоги без привязки к бумаге  {signedRub(-summary.accountCharges)}
    </p>}
    <div className="pf-assets-toolbar">
      <div className="pf-invest-tabs" aria-label="Состояние позиций">
        {scopes.map(([key, label]) => <button key={key} type="button" aria-pressed={scope === key}
          onClick={() => {
            if (key !== scope) {
              setExpanded(null);
              onScope(key);
            }
          }}>{label}</button>)}
      </div>
      <label className="pf-asset-search">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
        </svg>
        <input type="search" aria-label="Поиск бумаги" placeholder="Название или тикер" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </div>
    {filtered.length > 0 && <div className={selection ? 'pf-invest-workbench' : 'pf-invest-workbench pf-list-only'}>
      <div className="pf-invest-list" aria-label="Список бумаг">
      {table ?
      <div className="pf-table-scroll"><table className="pf-table pf-assets-table">
        <thead><tr><th scope="col">Бумага</th>
          {shown.map(key => <th scope="col" key={key} aria-sort={sort === key ? descending ? 'descending' : 'ascending' : 'none'}>
            <button type="button" onClick={() => selectSort(key)}>
              {scope === 'closed' && key === 'value' ? 'Выручка' : columns[key]} {sort === key && (descending ? '↓' : '↑')}
            </button>
          </th>)}
        </tr></thead>
        {filtered.map(group => <tbody key={group.id}>
          {group.label !== 'Все активы' && <tr><th colSpan={shown.length + 1}>{group.label}</th></tr>}
          {group.rows.map(row => {
            const id = group.id + '/' + row.ticker;
            return <tr key={id} className={expanded === id ? 'pf-asset-selected' : undefined}>
              <th scope="row"><button type="button" aria-expanded={expanded === id} aria-controls={expanded === id ? panelId : undefined}
                onClick={() => setExpanded(expanded === id ? null : id)}>
                <AssetMark row={row} />
                {securityName(row.ticker, row.instrument)}<small>{moneyFund(row.ticker) ?? row.ticker}</small>
                <span className="pf-mini-parts" aria-hidden="true">{profitParts(row).map(part =>
                  <i key={part.key} style={{flexGrow: Math.abs(part.value ?? 0), background: partColor(part)}} />)}</span>
              </button></th>
              {shown.map(key => {
                const value = scope === 'closed' && key === 'value' ? row.proceeds : cell(row, key, nav);
                const percentColumn = key === 'rate' || key === 'irr' || key === 'weight';
                return <td key={key} className={key === 'profit' || key === 'rate' || key === 'irr' ? tone(value) : ''}>
                  {percentColumn ? percent(value) : key === 'quantity' ? units(value ?? 0) : key === 'profit' ? signedRub(value) : rub(value)}
                </td>;
              })}
            </tr>;
          })}
        </tbody>)}
      </table></div> :
      filtered.map(group => <div key={group.id} className="pf-asset-group">
        {group.label !== 'Все активы' && <h3>{group.label}</h3>}
        {group.rows.map(row => {
          const id = group.id + '/' + row.ticker;
          return <Fragment key={id}>
            <AssetCard row={row} expanded={expanded === id} panelId={panelId}
              onToggle={() => setExpanded(expanded === id ? null : id)} />
            {inline && expanded === id && panel}
          </Fragment>;
        })}
      </div>)}
      </div>
      {!inline && panel}
    </div>}
    {!filtered.length && <p className="pf-empty-small pf-empty">
      {query || sector !== 'all' ? 'По выбранным фильтрам бумаг нет.' :
        scope === 'closed' ? 'За период нет операций по полностью проданным или погашенным позициям.' :
          'На конец выбранного периода открытых позиций нет.'}
    </p>}
  </section>;
}

function AssetMark({row}: {row: InvestmentRow}) {
  const government = isGovernmentBond(row.ticker);
  const fund = moneyFund(row.ticker);
  // Запрос отдельной картинки фонда мог бы раскрыть позицию из отчёта.
  const fundLogo = row.instrument?.source === 'report' ? null : fund === 'LQDT' ? lqdtLogo : fund === 'TMON' ? tmonLogo : null;
  return <span className={government ? 'pf-asset-mark is-government' : 'pf-asset-mark'} aria-hidden="true">
    {government ? <img className="pf-asset-emblem" src={minfinLogo} alt="" loading="lazy" /> : fundLogo ?
      <img className="pf-asset-logo" src={fundLogo} alt="" loading="lazy" /> : <>
        {row.ticker.slice(0, 2)}
        {row.instrument?.source !== 'report' && <CompanyLogo url={row.instrument?.logoUrl} ticker={row.ticker} className="pf-asset-logo" />}
      </>}
  </span>;
}

function AssetCard({row, expanded, panelId, onToggle}: {
  row: InvestmentRow; expanded: boolean; panelId: string; onToggle: () => void;
}) {
  return <article className={expanded ? "pf-asset pf-asset-selected" : "pf-asset"}>
    <button className="pf-asset-row" type="button" aria-expanded={expanded} aria-controls={expanded ? panelId : undefined} onClick={onToggle}>
      <AssetMark row={row} />
      <span className="pf-asset-name"><b>{securityName(row.ticker, row.instrument)}</b>
        <small>{moneyFund(row.ticker) ?? row.ticker} · {row.closed ? 'Закрыта ' + dateLabel(row.closed) : units(row.holding?.quantity ?? 0) + ' шт.'}</small>
      </span>
      <span className="pf-asset-values">
        {row.closed ? <b>{rub(row.proceeds)}</b> :
          <span className="pf-asset-amounts" title="Вложено в открытый остаток / Текущая стоимость">
            <small><span className="pf-sr-only">Вложено </span>{rub(row.invested)}</small>
            <span aria-hidden="true">/</span>
            <b><span className="pf-sr-only">Текущая стоимость </span>{rub(row.holding?.value ?? null)}</b>
          </span>}
        <small className={tone(row.total)}>{signedRub(row.total)}{row.periodRate !== null && <> · {percent(row.periodRate, true)}</>}</small>
      </span>
    </button>
  </article>;
}

function Details({ row, period }: { row: InvestmentRow; period: string }) {
  const tabs = ['Инвестиции', 'Позиция', 'Налоги'] as const;
  const [tab, setTab] = useState<typeof tabs[number]>('Инвестиции');
  const { ticker, holding, r, quote, openingGain, payouts, fees, taxes, proceeds, soldCost, unrealized, total } = row;
  const quantity = holding?.quantity ?? 0;
  const cost = row.closed ? 0 : row.invested;
  const average = cost !== null && quantity > 0 ? cost / quantity : null;
  const positionGain = unrealized ?? (quote !== null && cost !== null ? quantity * quote - cost : null);
  const usesBrokerCost = cost !== null && row.brokerCost !== null && (!r.complete || Math.abs(r.quantity - quantity) >= 1e-6);
  const [showHistory, setShowHistory] = useState(false);
  const sales = r.sales.filter(sale => !row.start || sale.date >= row.start);
  const saleResult = r.complete ? sales.reduce((sum, sale) => sum + sale.proceeds - sale.cost - sale.fees, 0) : null;

  return <div className="pf-asset-detail">
    <div className="pf-invest-tabs" aria-label="Аналитика бумаги">
      {tabs.map(name => <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}
    </div>
    {tab === 'Инвестиции' && <>
      <Breakdown row={row} parts={profitParts(row)} total={total} period={period.toLowerCase()} />
      <Rows rows={[
        ['База расчёта', rub(row.capital)],
        ['Доходность к вложениям за период', percent(row.periodRate, true)],
      ]}/>
      <details className="pf-extra">
        <summary>Как получился процент</summary>
        <Rows rows={[
          ['Стоимость на начало', rub(row.priorValue)],
          ['Покупки и ввод бумаг', rub(row.additions)],
          ['Стоимость на конец', rub(row.currentValue)],
        ]}/>
        {row.periodRate !== null && <p>{signedRub(row.total)} ÷ {rub(row.capital)} = {percent(row.periodRate,true)}</p>}
        <p className="pf-footnote">Делим чистую прибыль на стоимость позиции на начало периода плюс все покупки и ввод бумаг.
          Каждая повторная покупка увеличивает базу, даже если на неё пошла выручка от продажи.
          Время владения не взвешивается. Годовая XIRR показана отдельно.</p>
        {row.periodRate === null && <p className="pf-footnote">{row.capital === 0 ?
          'В периоде не было вложений. Отдельные выплаты учитываются только в рублях.' :
          'Недостаточно данных о движении бумаг или их стоимости.'}</p>}
      </details>
      {row.usedValuation && <p className="pf-footnote">Итог рассчитан по стоимости позиции на границах периода и операциям за период.</p>}
      {row.start && openingGain === null && row.priorValue === null && <p className="pf-warn-text">Не удалось оценить остаток на начало периода.</p>}
    </>}
    {tab === 'Позиция' && <>
      <p>{row.closed ? 'Позиция закрыта ' + dateLabel(row.closed) + '.' : 'Нереализованный результат на выбранную дату'}</p>
      {usesBrokerCost && <p className="pf-footnote">Себестоимость открытого остатка из снимка Т‑Инвестиций.</p>}
      {!row.closed && <strong className={'pf-result ' + tone(positionGain)}>{signedRub(positionGain)}</strong>}
      <Rows rows={[
        ['Количество', units(quantity) + ' шт.'],
        [usesBrokerCost && row.usesAverageCost ? 'Себестоимость по средней цене брокера' :
          usesBrokerCost ? 'Себестоимость остатка по данным брокера' : 'Себестоимость остатка FIFO', rub(cost)],
        ['Средняя себестоимость', rub(average)],
        ['Рыночная цена', rub(quote)],
        ['Рыночная стоимость', rub(row.closed ? 0 : holding?.value ?? null)],
        ['Результат к себестоимости', percent(positionGain !== null && cost ? positionGain / cost : null, true)],
      ]} />
    </>}
    {tab === 'Налоги' && <>
      <p>Удержано налогов по бумаге</p>
      <strong className="pf-result">{rub(taxes)}</strong>
      <SaleTax row={row} />
      <Rows rows={[
        ['Результат продаж после связанных комиссий', signedRub(saleResult)],
        ['Выручка от продаж', rub(proceeds)],
        ['Стоимость проданных партий FIFO', rub(r.complete ? soldCost : null)],
        ['Комиссии по бумаге', rub(fees)],
        ['Дивиденды и купоны', rub(payouts)],
      ]} />
    </>}
    {!r.complete && <p className="pf-warn-text">Истории покупок и продаж недостаточно для сверки себестоимости.</p>}

    <details className="pf-asset-more" onToggle={event => setShowHistory(event.currentTarget.open)}>
      <summary>Доходность, партии и операции</summary>
      {showHistory && <>
        <Rows rows={[[ 'XIRR инвестиции за период, годовая', percent(row.returnRate, true) ]]}/>
        <p className="pf-footnote">Учтены комиссии и налоги, для которых в операциях указана эта бумага.</p>
        <details className="pf-analysis-lots">
          <summary>Партии приобретения</summary>
          <p className="pf-footnote">FIFO · {ticker}</p>
          {r.complete && r.bought > 0 && <>
            <div className="pf-lot-meter"><i style={{width: r.quantity / r.bought * 100 + '%'}} /></div>
            <p className="pf-footnote">Продано {units(r.bought - r.quantity)} шт. · Осталось {units(r.quantity)} шт.</p>
          </>}
        {r.lots.length ? <div className="pf-table-scroll"><table className="pf-table">
          <thead><tr><th>Покупка</th><th>Куплено</th><th>Остаток</th><th>Цена</th><th>Комиссия покупки</th><th>Источник</th></tr></thead>
          <tbody>{r.lots.map(lot => <tr key={lot.id}>
            <th>{dateLabel(lot.date)}<small>{lot.account}</small></th>
            <td>{units(lot.bought)}</td><td>{r.complete ? units(lot.left) : '—'}</td>
            <td>{rub(lot.price)}</td><td>{rub(lot.fee)}</td><td>{lot.source} · {lot.currency}</td>
          </tr>)}</tbody>
        </table></div> : <p>Покупок в истории нет.</p>}
      </details>
      <details className="pf-extra">
        <summary>Продажи и списанные партии FIFO</summary>
        {sales.map(sale => <details key={sale.accountId + '/' + sale.id}>
          <summary>{dateLabel(sale.date)} · {sale.account} · {units(sale.quantity)} шт.</summary>
          <TradeDetails sale={sale} />
        </details>)}
        {!sales.length && <p>Продаж за период нет.</p>}
      </details>
      <details className="pf-extra">
        <summary>Все операции по бумаге за период ({row.operations.length})</summary>
        <div className="pf-table-scroll"><table className="pf-table">
          <thead><tr><th>Дата</th><th>Счёт</th><th>Операция</th><th>Количество</th><th>Сумма</th></tr></thead>
          <tbody>{row.operations.map(operation => <tr key={operation.accountId + '/' + operation.id}>
            <th>{dateLabel(operation.date)}</th><td>{operation.accountName}</td>
            <td>{OPERATION_LABELS[operation.type]}</td><td>{operation.quantity ? units(operation.quantity) : '—'}</td>
            <td>{cashAmount(operation.type === 'unmapped' ? null : operation.amount, operation.currency)}</td>
          </tr>)}</tbody>
        </table></div>
      </details>
      </>}
    </details>
  </div>;
}
