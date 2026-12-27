import { Fragment, useMemo, useState } from 'react';
import { positionResult, type FifoSale, type Lot } from './positionResult';
import { TradeDetails } from './TradeDetails';
import type { Import } from './ledger';
import { Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Link } from 'react-router-dom';
import { OPERATION_LABELS, type Day, type Holding, type Market, type Operation } from './ledger';

import { cashAmount, dateLabel, percent, rub, shortDate, signedRub, tone, units } from './format';
export { dateLabel, percent, rub, shortDate, signedRub, tone, units } from './format';

const compactValue = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 2 });

export function PortfolioMethod({ days }: { days: Day[] }) {
  const sums = days.reduce((result, day) => {
    result.deposit += day.flows.deposit;
    result.withdraw += day.flows.withdraw;
    result.income += day.flows.dividend + day.flows.coupon + day.flows.interest;
    result.tax += day.flows.tax;
    result.fee += day.flows.fee;
    return result;
  }, { deposit: 0, withdraw: 0, income: 0, tax: 0, fee: 0 });
  return <div className="pf-overview-notes">
    <details>
      <summary>Движение денег за период</summary>
      <dl className="pf-period-movements">
        <div><dt>Пополнения</dt><dd>{rub(sums.deposit)}</dd></div>
        <div><dt>Выводы</dt><dd>{rub(sums.withdraw)}</dd></div>
        <div><dt>Выплаты</dt><dd>{rub(sums.income)}</dd></div>
        <div><dt>Налоги</dt><dd>{rub(sums.tax)}</dd></div>
        <div><dt>Комиссии</dt><dd>{rub(sums.fee)}</dd></div>
      </dl>
    </details>
    <details>
      <summary>Как считается доходность</summary>
      <p>Прибыль равна изменению стоимости за вычетом чистых взносов. Доходность за период делит прибыль на начальную стоимость
        с поправкой на даты взносов и выводов. Вклад учитывается пропорционально времени, которое деньги провели в портфеле.</p>
      <p>TWR связывает дневные доходности. Подтверждённые переводы между выбранными счетами исключаются из внешних потоков.
        При пропуске котировок TWR участка считается по двум известным оценкам, если между ними нет внешних потоков.</p>
      <p>Для сравнения с теми же потоками MCFTR покупается по предыдущему закрытию на сумму взноса и продаётся по закрытию
        в день вывода. MCFTR включает дивиденды до налогов, RUSFARIND отражает денежный рынок.
        Источник данных — <a href="https://www.moex.com/ru/indices" target="_blank" rel="noreferrer">Московская биржа ↗</a></p>
    </details>
  </div>;
}

function PositionMix({ positions, nav, cash }: { positions: Holding[]; nav: number | null; cash: number | null }) {
  if (!nav || nav <= 0 || !positions.length || cash === null || cash < 0
    || positions.some(item => item.value === null || item.value <= 0)) return null;
  const items = positions.slice(0, 3).map((position, index) => ({
    name: position.ticker,
    value: position.value ?? 0,
    fill: 'var(--pf-holding-' + (index + 1) + ')',
  }));
  const remaining = positions.slice(3).reduce((sum, item) => sum + (item.value ?? 0), 0);
  if (remaining > 0) items.push({ name: 'Остальные', value: remaining, fill: 'var(--pf-holding-other)' });
  if (cash > 0) items.push({ name: 'Деньги', value: cash, fill: 'var(--pf-holding-cash)' });
  return <div className="pf-position-mix">
    <div className="pf-position-donut" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart accessibilityLayer={false}>
          <Pie data={items} dataKey="value" nameKey="name" innerRadius="65%" outerRadius="96%"
            stroke="var(--color-bg-base)" strokeWidth={1} isAnimationActive={false} />
          <Tooltip formatter={(value, name) => [rub(typeof value === 'number' ? value : null), name]}
            contentStyle={{
              background: 'var(--color-chart-tooltip-bg)',
              border: '1px solid var(--color-chart-tooltip-border)',
            }}
            itemStyle={{ color: 'var(--color-text-primary)' }} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pf-position-total">
        <span>Всего</span>
        <strong>{compactValue.format(nav)} ₽</strong>
      </div>
    </div>
    <ul className="pf-position-legend" aria-label="Доли от стоимости портфеля">
      {items.map(item => <li key={item.name}><i aria-hidden="true" style={{ backgroundColor: item.fill }} />
        <span>{item.name}</span><strong>{percent(item.value / nav)}</strong></li>)}
    </ul>
  </div>;
}

export function PositionTable({ accounts, positions, nav, cash, day, fx }: {
  accounts: Import[]; positions: Holding[]; nav: number | null; cash: number | null; day: string; fx?: Market['fx'];
}) {
  const gains = useMemo(() => new Map(positions.map(p => {
    const r = positionResult(accounts, p.ticker, p.instrument, day, fx);
    return [p.ticker, r.complete && !p.stale && p.value !== null ? p.value - r.cost : null];
  })), [accounts, positions, day, fx]);
  const sorted = [...positions].sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity));
  return <section className="pf-panel">
    <div className="pf-panel-head"><div><h2>Состав портфеля</h2><p>{dateLabel(day)} · {positions.length} поз.</p></div></div>
    <PositionMix positions={sorted} nav={nav} cash={cash} />
    {!positions.length ? <div className="pf-empty pf-empty-small">На эту дату открытых позиций нет.</div> :
      <div className="pf-table-scroll">
        <table className="pf-table pf-wide-table pf-positions-table">
          <thead><tr><th scope="col">Бумага</th><th className="pf-desktop-col" scope="col">Количество</th>
            <th className="pf-desktop-col" scope="col">Цена</th><th className="pf-desktop-col" scope="col">Дата цены</th>
            <th scope="col">Стоимость</th><th scope="col">Переоценка</th><th scope="col">Вес</th></tr></thead>
          <tbody>{sorted.map(position => <tr key={position.ticker}>
            <th scope="row"><div className="pf-instrument">
              {position.instrument?.id ? <Link to={`/company/${position.instrument.id}`}>{position.ticker}</Link> : <strong>{position.ticker}</strong>}
              <span>{position.instrument?.name}</span>
              <span className={`pf-mobile-position-data${position.stale ? ' pf-warn-text' : ''}`}>
                {units(position.quantity)} шт. × {rub(position.price)}{position.stale && position.quoteDate ?
                  ` · ${shortDate(position.quoteDate)}` : ''}
              </span></div></th>
            <td className="pf-desktop-col">{units(position.quantity)}</td><td className="pf-desktop-col">{rub(position.price)}</td>
            <td className={`pf-desktop-col${position.stale ? ' pf-warn-text' : ''}`}>
              {position.quoteDate ? dateLabel(position.quoteDate) : '—'}
            </td>
            <td>{rub(position.value)}</td>
            <td className={tone(gains.get(position.ticker) ?? null)}>{signedRub(gains.get(position.ticker) ?? null)}</td>
            <td>{percent(nav !== null && nav > 0 && position.value !== null ? position.value / nav : null)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </section>;
}

function operationValue(op: Operation): number | null {
  if (op.type === 'unmapped' || op.type === 'transfer_in' || op.type === 'transfer_out') return null;
  if (['buy', 'withdraw', 'fee', 'tax'].includes(op.type)) return -op.amount;
  return op.amount;
}

export function Operations({ rows, day, daily, onDaily, sales, lots, singleAccount }: {
  rows: Operation[];
  day: string;
  daily: boolean;
  onDaily: (daily: boolean) => void;
  sales: Map<string, FifoSale>;
  lots: Map<string, Lot>;
  singleAccount?: string;
}) {
  const [tradeId, setTradeId] = useState('');
  const [kind,setKind] = useState('all');
  const [search,setSearch] = useState('');
  const visible = (daily ? rows.filter(row => row.date === day) : [...rows]).filter(r => (kind === 'all' || r.type === kind) &&
    r.ticker.toLowerCase().includes(search.trim().toLowerCase())).reverse();
  return <section className="pf-panel">
    <div className="pf-panel-head">
      <div><h2>Журнал операций</h2><p>Показано операций — {units(visible.length)}</p></div>
      <div className="pf-range-controls"><label>Операция <select value={kind} onChange={e=>setKind(e.target.value)}>
        <option value="all">Все типы</option>{Object.entries(OPERATION_LABELS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
        <input aria-label="Фильтр журнала по тикеру" placeholder="Тикер" value={search} onChange={e=>setSearch(e.target.value)} /></div>
      <div className="pf-segment" aria-label="Даты журнала">
        <button type="button" aria-pressed={daily} onClick={() => onDaily(true)}>На дату</button>
        <button type="button" aria-pressed={!daily} onClick={() => onDaily(false)}>За период</button>
      </div>
    </div>
    {!visible.length ? <div className="pf-empty pf-empty-small">{daily ? 'За этот день' : 'За этот период'} операций нет.</div> :
      <div className="pf-table-scroll pf-journal">
        <table className="pf-table pf-wide-table pf-journal-table">
          <thead><tr><th scope="col">Дата</th><th scope="col">Операция</th><th className="pf-desktop-col" scope="col">Бумага</th>
            <th className="pf-desktop-col" scope="col">Количество</th><th scope="col">Деньги</th></tr></thead>
          <tbody>{visible.map(op => {
            const value = operationValue(op);
            const key = singleAccount ? singleAccount + '/' + op.id : op.id;
            const sale = sales.get(key);
            const lot = lots.get(key);
            return <Fragment key={op.id}><tr>
              <th scope="row">{dateLabel(op.date)}{op.accountName && <small>{op.accountName}</small>}</th>
              <td className={op.type === 'unmapped' ? 'pf-warn-text' : ''}>
                {sale || lot ? <button className="pf-text-button" type="button" aria-expanded={tradeId === key}
                  onClick={() => setTradeId(tradeId === key ? '' : key)}>{OPERATION_LABELS[op.type]}</button> :
                  op.internal ? 'Между выбранными счетами' : OPERATION_LABELS[op.type]}{op.type === 'unmapped' && <small>{op.code} {op.note}</small>}
                {op.ticker && <small className="pf-mobile-position-data">
                  {op.ticker}{op.quantity ? ` · ${units(op.quantity)} шт.` : ''}
                </small>}
              </td>
              <td className="pf-desktop-col">{op.ticker || '—'}</td>
              <td className="pf-desktop-col">{op.quantity ? units(op.quantity) : '—'}</td>
              <td className={op.type === 'exchange' ? undefined : tone(value)}>{cashAmount(value, op.currency, true)}
                {op.type === 'exchange' && op.counterAmount != null && <> / {cashAmount(op.counterAmount, op.counterCurrency, true)}</>}</td>
            </tr>
              {tradeId === key && (sale || lot) && <tr><td className="pf-journal-trade" colSpan={5}>
                {sale && <TradeDetails sale={sale} />}
                {lot && <dl className="ca-ledger pf-ledger">
                  <div><dt>Куплено</dt><dd>{units(lot.original)} шт. по {rub(lot.originalPrice)}</dd></div>
                  <div><dt>Комиссия покупки</dt><dd>{rub(lot.fee)}</dd></div>
                  <div><dt>Остаток партии на конец периода</dt><dd>{units(lot.left)} шт.</dd></div>
                </dl>}
              </td></tr>}
            </Fragment>;
          })}</tbody>
        </table>
      </div>}
  </section>;
}
