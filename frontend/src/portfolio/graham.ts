import type { Fundamentals } from './api';
import { isGovernmentBond, moneyFund } from './instrumentLabels';
import type { Holding } from './ledger';

export function asset(p: Holding) {
  if (moneyFund(p.ticker)) return 'money';
  if (isGovernmentBond(p.ticker) || p.instrument?.kind === 'bond') return 'bond';
  if (p.instrument?.kind === 'share' || (!p.instrument?.kind && p.instrument?.id != null)) return 'share';
  return 'other';
}

export function allocation(positions: Holding[], cash: number | null, nav: number | null, includeCash: boolean) {
  const sums = {share: 0, bond: 0, money: 0, other: 0};
  let complete = cash !== null && cash >= 0 && nav !== null && nav > 0;
  for (const p of positions) {
    if (p.stale || p.value === null || p.value < 0 || p.quantity < 0) complete = false;
    else sums[asset(p)] += p.value;
  }
  const reserve = sums.money + (cash ?? 0);
  const total = sums.share + sums.bond + reserve + sums.other;
  const defensive = sums.bond + (includeCash ? reserve : 0);
  const base = sums.share + defensive;
  const reliable = complete && nav !== null && Math.abs(total - nav) <= Math.max(1, nav * .001);
  const weight = reliable && base > 0 ? sums.share / base : null;
  return { ...sums, portfolioWeight: reliable && nav ? sums.share / nav : null, base, defensive, weight, reliable, outside: total - base };
}

type Cost = {fifoBasis: number | null; averageCost: number | null};
export function safety(positions: Holding[], model: Fundamentals | undefined, costs: Map<string, Cost>, useFifo = true) {
  const base = model?.shifts.indexOf(0) ?? -1;
  const rows = positions.filter(p => p.quantity > 0 && asset(p) === 'share').map(p => {
    const item = model?.instruments[p.ticker];
    const raw = item?.references[base];
    const ref = raw != null && raw > 0 ? raw : null;
    const cost = costs.get(p.ticker);
    const fifo = cost?.fifoBasis;
    const paid = useFifo ? fifo : cost?.averageCost;
    const average = paid != null && paid > 0 ? paid / p.quantity : null;
    const price = !p.stale && p.price != null && p.price > 0 && p.value != null && p.value > 0 ? p.price : null;
    return {holding: p, value: price === null ? 0 : p.value!, price, ref, average,
      fifo: fifo ? fifo / p.quantity : null, brokerAverage: cost?.averageCost ? cost.averageCost / p.quantity : null, basis: item?.basis, roe: item?.roe != null ? item.roe / 100 : null,
      margin: ref && price ? (ref - price) / ref : null,
      entry: ref && average ? (ref - average) / ref : null, scenarios: item?.references ?? []};
  }).sort((a,b) => b.value - a.value);
  const equityValue = rows.reduce((sum,row) => sum + row.value, 0);
  function aggregate(key: 'entry' | 'margin' | 'roe') {
    const covered = rows.filter(row => row[key] !== null && row.value > 0);
    const value = covered.reduce((sum,row) => sum + row.value, 0);
    const reference = covered.reduce((sum,row) => sum + (row.ref ?? 0) * row.holding.quantity, 0);
    const amount = covered.reduce((sum,row) => sum + (key === 'entry' ? row.average! * row.holding.quantity : row.value), 0);
    return { count: covered.length, reference, amount,
      coverage: equityValue && rows.every(row => row.value > 0) ? value / equityValue : null,
      average: value ? covered.reduce((sum,row) => sum + row.value * row[key]!, 0) / value : null,
      margin: reference ? (reference - amount) / reference : null };
  }
  return {rows, equityValue, entry: aggregate('entry'), market: aggregate('margin'), roe: aggregate('roe')};
}
