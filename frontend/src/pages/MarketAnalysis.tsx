import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchMacroCompanies, type MarketOverview, type MarketYear } from '../services/market.api';
import { sectorRu } from '../utils/sectors';
import { historical, discounts } from './marketStats';
import './MarketAnalysis.css';

function count(n: number, one: string, few: string, many: string) {
  const form = new Intl.PluralRules('ru').select(n);
  return n + ' ' + (form === 'one' ? one : form === 'few' ? few : many);
}

type Value = number | undefined | null;
const fmt = (x: Value, unit = '', digits = 2) => x == null ? '—' :
  x.toLocaleString('ru-RU', { maximumFractionDigits: digits }) + unit;
const pp = (x: Value) => x == null ? '—' : (x > 0 ? '+' : '') + fmt(x, ' п.п.');
const share = (n: Value, total: number) => n == null || !total ? '—' : fmt(n / total * 100, '%', 1);

function Table({ columns, rows }: { columns: string[]; rows: React.ReactNode[][] }) {
  return <div className="mo-table-wrap"><table className="mo-table">
    <thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
    <tbody>{rows.map(([name, ...cells]) => <tr key={String(name)}>
      <th scope="row">{name}</th>{cells.map((v, i) => <td key={columns[i + 1]}>{v}</td>)}
    </tr>)}</tbody>
  </table></div>;
}

function Breadth({ date, cycles }: { date: string; cycles: MarketYear['cycles'] }) {
  const { data, isError, refetch } = useQuery({
    queryKey: ['macro-companies', date], queryFn: () => fetchMacroCompanies(date), staleTime: 1800000,
  });
  const [compare, setCompare] = useState(false);
  const prior = (Number(date.slice(0, 4)) - 1) + date.slice(4).replace('-02-29', '-02-28');
  const past = useQuery({
    queryKey: ['macro-companies', prior], queryFn: () => fetchMacroCompanies(prior),
    enabled: compare, staleTime: 1800000,
  });
  const rows = data?.rows.filter(r => r.reference > 0 && r.price > 0) ?? [];
  if (isError) return <button onClick={() => refetch()}>Повторить загрузку цен</button>;
  if (!data) return <p>Сопоставляем цены с опорными оценками…</p>;
  if (!rows.length) return <p>Нет сопоставимых цен и оценок.</p>;
  const previous = past.data?.rows.filter(r => r.reference > 0 && r.price > 0) ?? [];
  const matched = rows.filter(r => previous.some(p => p.ticker === r.ticker));
  const baseline = previous.filter(p => matched.some(r => r.ticker === p.ticker));
  const cheap = discounts(rows, 0);
  const sectors = new Map<string, number>();
  for (const r of cheap) {
    const name = sectorRu(cycles?.sectors[r.ticker]) ?? 'Без отрасли';
    sectors.set(name, (sectors.get(name) ?? 0) + 1);
  }
  return <>
    <Table columns={['Скидка к опорной', 'Бумаг', 'Доля выборки', 'Прошли фильтр прибыли']}
      rows={[0, 10, 20, 30].map(t => {
        const subset = discounts(rows, t);
        return [t ? 'От ' + t + '%' : 'Любая', subset.length, share(subset.length, rows.length),
          cycles ? subset.filter(r => cycles.profitable.includes(r.ticker)).length : '—'];
      })} />
    {cheap.length > 0 && cycles && <p>Бумаги ниже опорной цены по отраслям{' — '}
      {Array.from(sectors).sort((a, b) => b[1] - a[1]).map(([s, n]) => s + ' (' + n + ')').join(' · ')}.</p>}
    <p className="mo-note">В выборке {count(rows.length, 'бумага', 'бумаги', 'бумаг')} с ценой и опорной оценкой из раздела «Экономика».
      Пороги вложены друг в друга. Фильтр требует положительного капитала и прибыли за последние 12 месяцев
      и каждый из трёх завершённых лет по обыкновенным акциям. Даже прибыльный бизнес может оказаться ловушкой стоимости.</p>
    <p>{!compare ? <button onClick={() => setCompare(true)}>Сравнить с прошлым годом</button>
      : past.isError ? <button onClick={() => past.refetch()}>Повторить сравнение</button>
      : !past.data ? 'Загружаем оценки за прошлый год…'
      : !matched.length ? 'Нет бумаг с оценками на обе даты.'
      : <>Сравнение охватывает {count(matched.length, 'бумагу', 'бумаги', 'бумаг')} с оценками на обе даты. Доля бумаг ниже опорной цены
        год назад составляла {share(discounts(baseline, 0).length, baseline.length)},
        сейчас — {share(discounts(matched, 0).length, matched.length)}.</>}</p>
  </>;
}

export default function MarketAnalysis({ data }: { data: MarketOverview }) {
  const [length, setLength] = useState(5);
  const [shift, setShift] = useState(0);
  const [opened, setOpened] = useState(false);
  const now = data.valuation.find(v => v.year === 'now');
  if (!now) return null;
  const year = Number(data.as_of.slice(0, 4));
  const history = (n: number) => data.valuation.filter(v => v.year !== 'now' && v.year >= year - n && v.year < year);
  const ten = history(10);
  const pe = historical(ten.map(v => v.pe), now.pe);
  const windows = now.cycles?.windows ?? [];
  const cycle = windows.find(w => w.length === length) ?? windows[0];
  const rate = now.ofz10;
  const simulated = rate == null ? null : rate + shift;
  const spread = (x: Value) => simulated == null || x == null ? null : x - simulated;
  const metrics = ['pe', 'pb', 'ps', 'dividend_yield', 'premium'] as const;
  const labels = ['P/E', 'P/B', 'P/S', 'Дивдоходность', 'E/P минус ОФЗ'];
  return <section className="mo-card mo-analysis" id="market-analysis">
    <div className="mo-card-head"><h2>Дорого ли стоит рынок?</h2></div>
    <p className="ma-lead">
      {pe.deviation == null ? 'Мало истории для оценки P/E.' :
        <>По P/E рынок {Math.abs(pe.deviation) < 0.05 ? 'на уровне медианы' :
          <>на <strong>{fmt(Math.abs(pe.deviation), '%', 1)}</strong> {pe.deviation < 0 ? 'дешевле' : 'дороже'} медианы</>} за {count(pe.n, 'год', 'года', 'лет')}
          {' '}({fmt(now.pe)} против {fmt(pe.median)}).</>}
      {now.premium != null && <> Разрыв E/P с десятилетними ОФЗ по всей выборке из {now.companies} компаний составляет <strong>{pp(now.premium)}</strong></>}
      {cycle && rate != null && <> В группе из {cycle.count} компаний с полной историей разрыв по текущей прибыли равен {pp(cycle.live_pct - rate)},
        по средней за {cycle.length} {cycle.length === 3 ? 'года' : 'лет'} — <strong>{pp(cycle.yield_pct - rate)}</strong></>}
    </p>
    <details><summary>Как нынешняя оценка выглядит на фоне прошлых лет</summary>
      <Table columns={['Показатель', 'Сейчас', 'Медиана 5 лет', 'Медиана 10 лет', 'К медиане 10 лет', 'Доля лет ниже текущего уровня']}
        rows={metrics.map((key, i) => {
          const a = historical(history(5).map(v => v[key]));
          const b = historical(ten.map(v => v[key]), now[key]);
          const unit = key === 'premium' ? ' п.п.' : key === 'dividend_yield' ? '%' : '';
          const current = now[key];
          const delta = current != null && b.median != null ? current - b.median : null;
          return [labels[i], fmt(now[key], unit), fmt(a.median, unit), fmt(b.median, unit),
            unit ? pp(delta) : fmt(b.deviation, '%', 1), fmt(b.below, '%', 0)];
        })} />
      <p className="mo-note">Последняя колонка показывает долю лет за десятилетие со значением строго ниже сегодняшнего.
        Берём доступные годовые наблюдения, минимум три. Состав меняется. P/S рассчитан по обыкновенным акциям
        вне финансового сектора с положительной выручкой{now.ps_count != null && ' (' + now.ps_count + ' сейчас)'}.</p>
    </details>
    <details><summary>Как менялись прибыль и капитал компаний</summary>
      {cycle ? <>
        <label>Усреднить прибыль за <select value={cycle.length} onChange={e => setLength(Number(e.target.value))}>
          {windows.map(w => <option key={w.length} value={w.length}>{w.length} {w.length === 3 ? 'года' : 'лет'}</option>)}
        </select></label>
        <p>В группе из {cycle.count} компаний P/E за последние 12 месяцев равен {cycle.live_pct > 0 ? fmt(100 / cycle.live_pct) : '—'},
          по средней годовой прибыли — {fmt(cycle.pe)}. E/P меняется с {fmt(cycle.live_pct, '%')} до {fmt(cycle.yield_pct, '%')}.</p>
        <Table columns={['Год', 'Выручка', 'Прибыль', 'Капитал', 'ROE', 'С убытком', 'Прибыль выросла']}
          rows={cycle.trend.map(r => [r.year, fmt(r.revenue), fmt(r.profit), fmt(r.equity), fmt(r.roe, '%', 1),
            share(r.losses, cycle.count), share(r.growing, cycle.count)])} />
        <p className="mo-note">Суммы в трлн ₽ без поправки на инфляцию. Берём обыкновенные акции с полной историей прибыли,
          включая убытки. Для выручки исключаем финансовый сектор ({count(cycle.sales_count, 'компания', 'компании', 'компаний')} в расчёте).
          Для расчёта капитала есть данные по группе из {cycle.equity_count} компаний. ROE считаем по среднему капиталу на начало и конец года.
          Рост прибыли измеряем год к году. Выбранный период меняет также вывод и сравнение с ОФЗ.</p>
      </> : <p>Нет полной серии годовых отчётов для усреднения прибыли.</p>}
    </details>
    <details><summary>Что изменится при другой доходности ОФЗ</summary>
      {simulated == null ? <p>Нет данных о доходности ОФЗ.</p> : <>
        <label>Доходность десятилетних ОФЗ <input type="range" min="-5" max="5" step="0.5" value={shift}
          onChange={e => setShift(Number(e.target.value))} /> <strong>{fmt(simulated, '%')}</strong></label>
        <button onClick={() => setShift(0)}>Сбросить</button>
        <Table columns={['Показатель', 'Значение', 'Разрыв с ОФЗ сейчас', 'В сценарии']}
          rows={([['E/P всей выборки', now.earnings_yield], ['E/P за 12 мес. (полная история)', cycle?.live_pct],
            ['E/P по средней прибыли', cycle?.yield_pct],
            ['Дивдоходность', now.dividend_yield]] as const).map(([name, x]) =>
            [name, fmt(x, '%'), pp(x == null || rate == null ? null : x - rate), pp(spread(x))])} />
        <p className="mo-note">Меняется только доходность ОФЗ относительно средней за месяц. Для прошлых лет взята средняя за год.
          E/P показывает прибыль на рубль цены. Акционер получает только её распределённую часть в виде дивидендов.
          Разрыв с ОФЗ не прогнозирует доходность акций.</p>
      </>}
    </details>
    <details onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
      <summary>Сколько акций торгуется ниже опорной стоимости</summary>
      {opened && <Breadth date={data.as_of} cycles={now.cycles} />}
    </details>
  </section>;
}
