import { useState } from 'react';
import type { TooltipContentProps } from 'recharts';
import { benchmarkDifference, type BenchmarkPoint } from './analysisSeries';
import { benchmarkPercent, dateLabel, percentagePoints, rub, signedRub, tone } from './format';
import { money } from './period';

export function useBenchmarkSettings(start: string) {
  const [matchFlows, setMatchFlows] = useState(true);
  const [scenario, setScenario] = useState({start, amount: ''});
  return {matchFlows, setMatchFlows, amount: scenario.start === start ? scenario.amount : '',
    setAmount: (amount: string) => setScenario({start, amount})};
}

export type BenchmarkSettings = ReturnType<typeof useBenchmarkSettings>;

export function BenchmarkSummary({ point, start, end, scope, settings, manual, indexCapital, hasQuotes, twr }: {
  point?: BenchmarkPoint;
  start: string;
  end: string;
  scope?: string;
  settings: BenchmarkSettings;
  manual: boolean;
  indexCapital: number | null;
  hasQuotes: boolean;
  twr: boolean;
}) {
  const rows = [
    {label: 'Стоимость на дату', portfolio: point?.portfolioValue, index: point?.indexValue, value: rub, delta: signedRub},
    {label: 'Прибыль за период', portfolio: point?.portfolioProfit, index: point?.indexProfit, value: signedRub, delta: signedRub},
    {label: twr ? 'Доходность TWR' : 'Доходность за период', portfolio: twr ? point?.portfolioTwr : point?.portfolioReturn,
      index: twr ? point?.indexTwr : point?.indexReturn, value: benchmarkPercent, delta: percentagePoints},
  ];
  return <section className="pf-benchmark" aria-label="Сравнение с MCFTR">
    <div className="pf-benchmark-head">
      <strong>Сравнение с MCFTR{point?.indexDate && point.indexDate < end &&
        <small> · индекс за {dateLabel(point.indexDate)}</small>}</strong>
      <span>{dateLabel(start)} – {dateLabel(end)}{scope && ` · ${scope}`}</span>
    </div>
    <table className="pf-benchmark-table">
      <thead><tr><th scope="col">Показатель</th><th scope="col">Портфель</th><th scope="col">MCFTR</th>
        <th scope="col" title="Значение портфеля минус значение MCFTR">Разница</th></tr></thead>
      <tbody>{rows.map((row, index) => {
        const difference = benchmarkDifference(row.portfolio, row.index);
        const rounded = difference !== null && row.delta === signedRub ? money(difference) : difference;
        const relativeValue = index === 0 && difference !== null && row.index != null && row.index > 0 ? difference / row.index : null;
        return <tr key={row.label}>
          <th scope="row">{row.label}</th>
          <td>{row.value(row.portfolio ?? null)}</td>
          <td>{row.value(row.index ?? null)}</td>
          <td className={tone(rounded)}>{row.delta(rounded)}{relativeValue !== null &&
            <small title="Разница в стоимости относительно MCFTR">{benchmarkPercent(relativeValue)}</small>}</td>
        </tr>;
      })}</tbody>
    </table>
    {hasQuotes ? <div className="pf-benchmark-options">
      <label className="pf-benchmark-input"><input type="checkbox" checked={settings.matchFlows}
        onChange={event => settings.setMatchFlows(event.target.checked)} />MCFTR с теми же пополнениями и выводами</label>
      {manual ? <label className="pf-benchmark-input">Сумма для MCFTR, ₽
        <input type="number" min="0" inputMode="decimal" value={settings.amount} placeholder="На начало периода"
          onChange={event => settings.setAmount(event.target.value)} />
      </label> : <span className="pf-benchmark-basis">Старт индекса {rub(indexCapital)}</span>}
      {!settings.matchFlows && <small>Стоимость портфеля включает его взносы и выводы. Прибыль учитывает эти потоки отдельно.</small>}
      {twr && <small>TWR индекса считается по изменению MCFTR. Стоимость и прибыль индекса рассчитаны по выбранному сценарию.</small>}
      {point?.portfolioValue == null && <small>Оценка портфеля на выбранную дату недоступна.</small>}
      {point?.indexValue == null && (!manual || indexCapital !== null) &&
        <small>Для расчёта стоимости индекса нужны котировки на границах периода и данные по потокам выбранного сценария.</small>}
    </div> : <p className="pf-footnote">За выбранный период не хватает котировок MCFTR.</p>}
  </section>;
}

export function BenchmarkHover({ active, label, payload, point, mode }: Pick<TooltipContentProps, 'active' | 'label' | 'payload'> & {
  point?: BenchmarkPoint;
  mode: 'value' | 'profit' | 'growth' | 'twr';
}) {
  const rows = payload.flatMap(item => typeof item.value === 'number' ?
    [{value: item.value, name: item.name, color: item.color, key: String(item.dataKey)}] : []);
  if (!active || !label || !rows.length) return null;
  const inRubles = mode === 'value' || mode === 'profit';
  const pair = mode === 'value' ? [point?.portfolioValue, point?.indexValue] : mode === 'profit' ?
    [point?.portfolioProfit, point?.indexProfit] : mode === 'twr' ? [point?.portfolioTwr, point?.indexTwr] :
      [point?.portfolioReturn, point?.indexReturn];
  const difference = benchmarkDifference(pair[0], pair[1]);
  return <div className="pf-chart-tooltip">
    <strong>{dateLabel(String(label))}</strong>
    <dl>{rows.map(row => <div key={row.key}>
      <dt><i style={{background: row.color}} />{row.name}</dt>
      <dd>{inRubles ? mode === 'profit' ? signedRub(row.value) : rub(row.value) : benchmarkPercent(row.value)}</dd>
    </div>)}
    {difference !== null && <div className="pf-tooltip-delta"><dt>Портфель − MCFTR</dt>
      <dd className={tone(difference)}>{inRubles ? signedRub(money(difference)) : percentagePoints(difference)}</dd></div>}</dl>
  </div>;
}
