import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { sectorRu } from '../utils/sectors';
import type { Fundamentals } from './api';
import type { MarketOverview } from '../services/market.api';
import { marketPolicy, needsReview } from './marketPolicy';
import { allocation, safety } from './graham';
import { investmentRows } from './investmentRows';
import { dateLabel, signedRub } from './format';
import type { Holding, Import, Market } from './ledger';
import { percent, rub, tone, units } from './PortfolioHistory';

const groupBy = (positions: Holding[], key: (p: Holding) => string | null) => {
  const sums = new Map<string, number>();
  for (const p of positions) {
    const group = key(p);
    if (group && p.value !== null && p.value > 0) sums.set(group, (sums.get(group) ?? 0) + p.value);
  }
  return Array.from(sums).sort((a, b) => b[1] - a[1]);
};

function Concentration({ title, sums, total, initial }: {
  title: string; sums: [string, number][]; total: number | null; initial: number;
}) {
  const [limit, setLimit] = useState(initial);
  const known = sums.reduce((sum, [, value]) => sum + value, 0);
  return <section className="pf-panel pf-exposure">
    <div className="pf-panel-head">
      <div><h2>{title}</h2><p>{total && total > 0 ? `${percent(known / total)} стоимости портфеля в группах` : 'Вес от стоимости портфеля'}</p></div>
      <label className="pf-limit"><span>Лимит, %</span>
        <input aria-label={`Лимит · ${title}`} type="number" min={1} max={100} value={limit}
          onChange={event => {
            const n = event.target.valueAsNumber;
            if (Number.isFinite(n)) setLimit(Math.min(100, Math.max(1, n)));
          }} />
      </label>
    </div>
    {!total || total <= 0 || !sums.length ? <div className="pf-empty pf-empty-small">Недостаточно данных для оценки веса.</div> :
      <ol className="pf-bars">
        {sums.map(([name, value]) => {
          const weight = value / total;
          const over = weight * 100 > limit;
          return <li key={name}>
            <div><span>{name}</span><strong className={over ? 'pf-warn-text' : ''}>
              {percent(weight)}{over && <small> выше лимита</small>}
            </strong></div>
            <div className="pf-bar" aria-hidden="true">
              <i className={over ? 'pf-over' : ''} style={{ width: `${Math.min(100, weight * 100)}%` }} />
              <b style={{ left: `${limit}%` }} />
            </div>
          </li>;
        })}
      </ol>}
  </section>;
}

export default function PortfolioRisk({ positions, nav, model, pending, error, accounts, market, day, cash, overview, today = day, loadingMarket }: {
  overview?: MarketOverview;
  today?: string;
  loadingMarket?: boolean;
  positions: Holding[];
  nav: number | null;
  model: Fundamentals | undefined;
  pending: boolean;
  error: boolean;
  accounts: Import[];
  market: Market;
  day: string;
  cash: number | null;
}) {
  const [manual, setManual] = useState<number | null>(null);
  const [allowGrowth, setAllowGrowth] = useState(false);
  const {signal, reason} = marketPolicy(overview,day,today);
  const unclassified = positions.some(p => !p.instrument?.kind && p.instrument?.id == null);
  const target = manual ?? (signal ? Math.min(signal.target, allowGrowth ? 75 : 50) : null);
  const [includeCash, setIncludeCash] = useState(true);
  const [useFifo, setUseFifo] = useState(true);
  const balance = allocation(positions, cash, nav, includeCash);
  const {weight, base, defensive} = balance;
  const delta = target === null ? 0 : base * target / 100 - balance.share;
  const defense = includeCash ? 'Защитная часть' : 'Облигации';
  const costs = useMemo(() => new Map(investmentRows(accounts, market, day, positions).rows.map(r => [r.ticker, r])),
    [accounts, market, day, positions]);
  const {rows: stats, equityValue, market: current, entry, roe} = safety(positions, model, costs, useFifo);
  const issuer = groupBy(positions, p => p.instrument?.issuer || null);
  const sectors = groupBy(positions, p => sectorRu(p.instrument?.sector));
  const outside = weight !== null && (weight < .25 || weight > .75);
  const above = stats.filter(row => row.margin !== null && row.margin < 0);
  return <>
    <section className="pf-panel">
      <div className="pf-panel-head"><div><h2>Баланс по Грэму</h2>
        <p>{dateLabel(day)} · {unclassified ? 'Уточняем классы активов' : <>Акции во всём портфеле <strong>{percent(balance.portfolioWeight)}</strong> · {rub(balance.share)} из {rub(nav)}</>}</p></div>
        <div className="pf-chart-mode" aria-label="Цель по акциям и защитной части">
          <button type="button" aria-pressed={manual === null} onClick={() => setManual(null)}>По рынку</button>
          {[25,50,75].map(n => <button key={n} type="button" aria-pressed={manual === n}
            onClick={() => setManual(n)}>{n} / {100-n}</button>)}
        </div>
      </div>
      <div className="pf-policy">
        <div className="pf-panel-head"><strong>{target === null ? 'Цель пока не определена' :
          (manual === null ? 'Цель по рынку' : 'Ручной сценарий') + ' · ' + target + '% акций / ' + (100-target) + '% защиты'}</strong>
          <Link className="pf-text-button" to="/market">Рынок ↗</Link></div>
        {signal ? <>
          <div className="pf-policy-values">
            <div>P/E рынка <strong>{units(signal.pe)}</strong>Медиана ({signal.years} лет) · {units(signal.median)}</div>
            <div>Прибыль / цена <strong>{units(signal.earnings)}%</strong>Компаний в выборке · {signal.companies}</div>
            <div>ОФЗ на 10 лет <strong>{units(signal.ofz)}%</strong>Средняя за месяц</div>
            <div>Разница E/P и ОФЗ <strong>{signal.spread > 0 ? '+' : ''}{units(signal.spread)} п. п.</strong>
              {signal.spread < 0 ? 'Выше доходность ОФЗ' : signal.spread >= 5 ? 'Широкий разрыв' : 'Узкий разрыв'}</div>
          </div>
          <p>P/E {signal.price < 0 ? 'минимум на 20% ниже медианы' : signal.price > 0 ? 'минимум на 20% выше медианы' : 'в пределах 20% от медианы'}.
            {' '}{signal.spread < 0 ? 'Прибыль на рубль цены уступает доходности ОФЗ.' :
              signal.spread >= 5 ? 'Разница в пользу акций достигает 5 п. п. или больше.' : 'Преимущество акций меньше 5 п. п.'}
            {' '}Модель даёт {signal.target}% акций{signal.target > 50 && !allowGrowth && manual === null ? ', действует ограничение 50%' : ''}.</p>
          {manual === null && signal.target > 50 && <label><input type="checkbox" checked={allowGrowth}
            onChange={e => setAllowGrowth(e.target.checked)} /> Допускаю долю акций выше 50% и готов к глубокой просадке</label>}
          <div className="pf-panel-hint">Индекс на {dateLabel(signal.indexDate)} · ОФЗ на {dateLabel(signal.rateDate)} · E/P не прогнозирует доходность.</div>
        </> : <p role="status">{loadingMarket ? 'Загружаем сводку рынка…' : reason}</p>}
        <details><summary>Как выбрана цель по рынку</summary>
          <p>«Разумный инвестор», главы 3–5. Базовая пропорция 50/50, пределы доли акций 25–75%.
            Грэм иллюстрирует возврат к равным долям при 45% и 55%. Единой формулы выбора крайних долей он не даёт.</p>
          <p>Правила проекта. Сравниваем P/E с медианой годовых P/E за последние 10 завершённых лет.
            Низкий P/E ниже медианы минимум на 20%, высокий превышает её минимум на 20%.</p>
          <table className="pf-table"><thead><tr><th>E/P − ОФЗ</th><th>Низкий P/E</th><th>Средний</th><th>Высокий</th></tr></thead>
          <tbody><tr><th>Ниже 0</th><td>50%</td><td>40%</td><td>25%</td></tr>
          <tr><th>От 0 до 5 п. п., исключая 5</th><td>50%</td><td>50%</td><td>40%</td></tr>
          <tr><th>От 5 п. п.</th><td>75%</td><td>60%</td><td>50%</td></tr></tbody></table>
          <p>Порог пересмотра для всех целей — 5 п. п. или выход за 25–75%. Выборка включает торгующиеся сегодня компании с проверенной отчётностью.
            Состав меняется по годам. P/E и E/P связаны, сравнение с ОФЗ учитывает уровень ставок.</p>
        </details>
      </div>
      <label className="pf-panel-hint"><input type="checkbox" checked={includeCash}
        onChange={e => setIncludeCash(e.target.checked)} /> Включить деньги и фонды денежного рынка в защитную часть</label>
      {unclassified ? <p role="status">Не определён класс части бумаг. Расчёт ребалансировки приостановлен до сверки.</p> : weight !== null ? <>
        <div className="pf-risk-metrics pf-balance">
          <div><span>{balance.outside > .01 ? "Акции в расчёте" : "Акции"}</span><strong>{percent(weight)}</strong><small>{rub(balance.share)}</small></div>
          <div><span>{defense}</span><strong>{percent(1-weight)}</strong><small>{rub(defensive)}</small></div>
        </div>
        <div className="pf-corridor" aria-hidden="true">
          <i style={{width: weight * 100 + '%'}}/>{target !== null && <b style={{left: target + '%'}}/>}
        </div>
        <div className="pf-scale"><span>25%</span><span>50%</span><span>75%</span></div>
        <strong className={outside ? 'pf-warn-text' : ''}>{outside ? (weight > .75 ? 'Акций больше 75%' : 'Акций меньше 25%') : 'Доля акций в пределах 25–75%'}</strong>
        {target !== null && <div aria-live="polite">
          <p className="pf-rebalance">Отклонение от цели {units(weight*100-target)} п. п. ·
            {' '}{needsReview(weight,target) ? 'Порог пересмотра достигнут' : 'Ребалансировка пока не требуется'}</p>
          {outside && <p>До ближайшей границы {weight < .25 ? '25%' : '75%'} — {rub(Math.abs(base*(weight < .25 ? .25 : .75)-balance.share))} при перераспределении.</p>}
          {needsReview(weight,target) && <p className="pf-rebalance">{Math.abs(delta) < .005 ? 'Цель достигнута' :
          <>Для точного баланса {target}/{100-target} перераспределение составит <strong>{rub(Math.abs(delta))}</strong> {delta > 0 ?
            (includeCash ? 'из защитной части в акции' : 'из облигаций в акции') :
            (includeCash ? 'из акций в защитную часть' : 'из акций в облигации')}.
            {' '}Без продаж потребуется пополнение на <strong>{rub(Math.abs(delta) / (delta > 0 ? 1-target/100 : target/100))}</strong>
            {delta > 0 ? ' в акции.' : includeCash ? ' в защитную часть.' : ' в облигации.'}</>}</p>}
          {needsReview(weight,target) && delta > 0 && current.margin !== null && current.margin < 0 && <p className="pf-warn-text">
            У оценённых акций портфеля отрицательный запас по рынку ({percent(current.margin)}).
            Увеличение доли акций не предполагает пропорциональную докупку этих бумаг.</p>}
        </div>}
      </> : <p className="pf-warn-text">{balance.reliable ? 'Нет активов выбранных классов.' :
        'Для расчёта нужны полные цены, неотрицательные остатки и сверка суммы позиций с портфелем.'}</p>}
      <p className="pf-panel-hint">{balance.reliable && <>В расчёте {rub(base)} из {rub(nav)}. Вне расчёта {rub(balance.outside)}. </>}
        {!balance.reliable && "По доступным ценам · "}Облигации {rub(balance.bond)} · Деньги {rub(cash)} · Денежный рынок {rub(balance.money)} · Прочее {rub(balance.other)}.
        {' '}Кредитное качество облигаций не проверяется. Расчёт без комиссий и округления до лота.</p>
    </section>
    <section className="pf-panel pf-analysis">
      <div className="pf-panel-head"><div><h2>Запас прочности акций</h2>
        <p>Обе цены сравниваются с опорной стоимостью на {dateLabel(day)}</p></div>
        <Link className="pf-text-button" to="/valuation">Методика ↗</Link>
      </div>
      {pending && <p className="pf-panel-hint" role="status">Загружаем оценку и отчётность…</p>}
      {error && <p className="pf-panel-hint pf-warn-text" role="alert">Фундаментальные данные временно недоступны.</p>}
      <div className="pf-chart-mode" aria-label="Цена для расчёта запаса">
        <button type="button" aria-pressed={!useFifo} onClick={() => setUseFifo(false)}>Средняя брокера</button>
        <button type="button" aria-pressed={useFifo} onClick={() => setUseFifo(true)}>FIFO</button>
      </div>
      {!stats.length ? <p className="pf-panel-hint">На выбранную дату нет открытых длинных позиций в акциях.</p> : <>
        <div className="pf-risk-metrics">
          {[entry,current].map((metric,i) => <div key={i}>
            <span>{i ? 'По рыночным ценам' : useFifo ? 'По FIFO' : 'По средним ценам покупки'}</span>
            <strong className={tone(metric.margin)}>{percent(metric.margin,true)}</strong>
            <small>{metric.count > 0 ? signedRub(metric.reference - metric.amount) + ' до опорной' : 'Недостаточно данных'}</small>
            <small>Оценено {metric.count} из {stats.length} · {percent(metric.coverage)} стоимости акций</small>
          </div>)}
        </div>
        <p className="pf-panel-hint">Средний запас с учётом рыночных весов по покупке {percent(entry.average,true)}, по рынку {percent(current.average,true)}.
          {' '}Средний ROE {percent(roe.average)} (покрытие {percent(roe.coverage)}).</p>
        {!!above.length && <p className="pf-warn-text">Выше опорной торгуются {above.map(r => r.holding.ticker).join(', ')}.</p>}
        <div className="pf-table-scroll"><table className="pf-table pf-wide-table">
          <thead><tr>{['Акция','Вес в акциях','Средняя FIFO','Средняя брокера','Рынок','Опорная','Запас по покупке','Запас по рынку','ROE','Отчёт'].map(h =>
            <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{stats.map(row => <tr key={row.holding.ticker}>
            <th scope="row">{row.holding.ticker}</th><td>{percent(equityValue && stats.every(r => r.value > 0) ? row.value/equityValue : null)}</td>
            <td>{useFifo ? <strong>{rub(row.fifo)}</strong> : rub(row.fifo)}</td>
            <td>{useFifo ? rub(row.brokerAverage) : <strong>{rub(row.brokerAverage)}</strong>}</td><td>{rub(row.price)}</td><td>{rub(row.ref)}</td>
            <td className={tone(row.entry)}>{percent(row.entry,true)}</td><td className={tone(row.margin)}>{percent(row.margin,true)}</td>
            <td>{percent(row.roe)}</td><td>{row.basis || '—'}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="pf-panel-hint">FIFO показывает среднюю цену оставшихся бумаг, если первыми продавались самые ранние покупки.
          Используем FIFO брокера, при отсутствии восстанавливаем по операциям. Средняя брокера берётся отдельно из снимка.
          Для запаса по покупке учитываем только бумаги с выбранной ценой.
          {' '}Прочерк означает, что данных нет. Бумаги без актуальной цены или опорной исключены из итогового запаса.</p>
        <details><summary>Как рассчитан запас</summary>
          <p>Запас по акции = 1 − цена / опорная. Для всей группы делим общую себестоимость или рыночную стоимость на сумму опорных стоимостей с учётом количества и вычитаем результат из единицы.</p>
          <p>По покупке {rub(entry.count ? entry.amount : null)} при опорной {rub(entry.reference || null)}.
            По рынку {rub(current.count ? current.amount : null)} при опорной {rub(current.reference || null)}.
            Отдельно показано среднее процентов отдельных бумаг с весами по рынку. Состав групп может различаться.</p>
        </details>
      </>}
    </section>
    <section className="pf-panel">
      <div className="pf-panel-head"><div><h2>Диверсификация акций</h2>
        <p>Выпусков в портфеле {stats.length} · Ориентир Грэма от 10 до 30. Лимиты ниже задаются отдельно для всего портфеля.</p></div></div>
      <div className="pf-risk-grid">
        <Concentration title="По эмитентам" sums={issuer} total={nav} initial={15} />
        <Concentration title="По отраслям" sums={sectors} total={nav} initial={30} />
      </div>
    </section>
    <section className="pf-panel">
      <div className="pf-panel-head"><div><h2>Если доходность ОФЗ изменится</h2>
        <p>Переоценка акций при сдвиге безрисковой ставки на ±3 п. п.</p></div>
        {model?.rate != null && <span className="pf-rate">{units(model.rate)}% · {model.source}</span>}</div>
      {!model || model.rate === null || !stats.length ? <div className="pf-empty pf-empty-small">Для выбранной даты мало данных для сценария.</div> :
        <div className="pf-table-scroll">
          <table className="pf-table pf-wide-table">
            <thead><tr><th scope="col">Сценарий</th><th scope="col">Ставка</th><th scope="col">Опорная к рынку</th>
              <th scope="col">Сдвиг опорной</th><th scope="col">Покрытие акций</th></tr></thead>
            <tbody>{model.shifts.map((shift, index) => {
              const rows = stats.filter(item => item.value > 0 && (item.scenarios[index] ?? 0) > 0 && item.ref != null);
              const market = rows.reduce((sum, row) => sum + row.value, 0);
              const reference = rows.reduce((sum, row) => sum + (row.scenarios[index] ?? 0) * row.holding.quantity, 0);
              const previous = rows.reduce((sum, row) => sum + (row.ref ?? 0) * row.holding.quantity, 0);
              const upside = market ? reference / market - 1 : null;
              const change = previous ? reference / previous - 1 : null;
              return <tr key={shift}>
                <th scope="row">{shift === 0 ? 'Базовая' : `${shift > 0 ? '+' : '−'}${Math.abs(shift)} п. п.`}</th>
                <td>{units((model.rate ?? 0) + shift)}%</td><td className={tone(upside)}>{percent(upside, true)}</td>
                <td className={tone(change)}>{percent(change, true)}</td><td>{percent(equityValue ? market / equityValue : null)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      <p className="pf-panel-hint">Сценарии меняют только доходность ОФЗ в модели. «Опорная к рынку» показывает,
        на сколько изменилась бы стоимость покрытых акций, если бы их цены совпали с расчётными. Горизонт и вероятность здесь не оцениваются.</p>
    </section>
  </>;
}
