import Decimal from 'decimal.js';
import { addDays, type Day } from './ledger';

export const ranges = [['today','Сегодня'], ['week','Неделя'], ['1','1 мес.'], ['3','3 мес.'],
  ['6','6 мес.'], ['12','12 мес.'], ['36','3 года'], ['60','5 лет'], ['ytd','С начала года'],
  ['all','Всё время'], ['custom','Свой период']] as const;

export function periodStart(mode: string, end: string, first: string, custom: string) {
  let start = first;
  if (mode === 'today') start = end;
  else if (mode === 'week') start = addDays(end,-6);
  else if (mode === 'ytd') start = end.slice(0,4) + '-01-01';
  else if (mode === 'custom') start = custom || first;
  else if (mode !== 'all') {
    const d = new Date(end);
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - Number(mode));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth()+1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day,last));
    start = addDays(d.toISOString().slice(0,10),1);
  }
  return start > end ? end : start < first ? first : start;
}

export const money = (x: number) => Number.isInteger(x) ? x : new Decimal(x).toDecimalPlaces(2).toNumber();
export const netFlow = (d: Day) => money(d.flows.deposit + d.securitiesIn - d.flows.withdraw - d.securitiesOut);

export function timeWeightedCapital(opening: number | null, start: string, end: string, flows: [string, number][]) {
  if (opening === null) return null;
  const until = Date.parse(addDays(end, 1));
  const length = until - Date.parse(start);
  if (!(length > 0)) return null;
  return opening + flows.reduce((capital, [date, flow]) =>
    capital + flow * Math.max(0, Math.min(1, (until - Date.parse(date)) / length)), 0);
}

export function returnOnCapital(profit: number | null, capital: number | null) {
  return profit !== null && capital !== null && capital > 0 ? profit / capital : null;
}

export function xirr(flows: [string,number][]) {
  const sums = new Map<string,number>();
  for (const [date,v] of flows) sums.set(date, money((sums.get(date) ?? 0) + v));
  const ordered = Array.from(sums).filter(([,v]) => v !== 0).sort(([a],[b]) => a.localeCompare(b));
  if (ordered.length < 2) return null;
  const changes = ordered.slice(1).filter(([, value], i) => Math.sign(value) !== Math.sign(ordered[i][1])).length;
  if (!changes) return null;
  const origin = Date.parse(ordered[0][0]);
  const terms = ordered.map(([date, value]) => ({ years: (Date.parse(date) - origin) / 31536000000, value }));
  const lastYear = terms[terms.length - 1].years;
  const npv = (logRate: number) => {
    const anchor = logRate < 0 ? lastYear : 0;
    return terms.reduce((sum, term) => sum + term.value * Math.exp(-logRate * (term.years - anchor)), 0);
  };
  function bisect(start: number, end: number) {
    let lo = start, hi = end;
    const sign = Math.sign(npv(lo));
    for (let step = 0; step < 55; step++) {
      const middle = (lo + hi) / 2;
      const value = npv(middle);
      if (value === 0) return middle;
      if (Math.sign(value) === sign) lo = middle;
      else hi = middle;
    }
    return (lo + hi) / 2;
  }
  if (changes === 1) {
    if (Math.sign(npv(-18)) === Math.sign(npv(18))) return null;
    return Math.expm1(bisect(-18, 18));
  }
  // With repeated changes of cash-flow sign, look for distinct bracketed roots.
  const roots: number[] = [];
  let previous = -18;
  let previousValue = npv(previous);
  for (let step = 1; step <= 360; step++) {
    const next = -18 + step / 10;
    const value = npv(next);
    if (value === 0) roots.push(next);
    else if (previousValue !== 0 && Math.sign(previousValue) !== Math.sign(value)) roots.push(bisect(previous, next));
    if (roots.length > 1) return null;
    previous = next;
    previousValue = value;
  }
  return roots.length === 1 ? Math.expm1(roots[0]) : null;
}

export function periodMetrics(days: Day[]) {
  const opening = days[0]?.previousNav ?? null;
  const closing = days.at(-1)?.nav ?? null;
  const net = money(days.reduce((s,d) => s+netFlow(d),0));
  const clean = opening !== null && closing !== null && !days.some(d => d.issues || d.returnBreak);
  let chain: number | null = 1;
  let exposure = false;
  let lastValued = opening;
  let pending = false;
  const series = days.map(d => {
    if (chain === null) return null;
    if (d.returnBreak || d.issues) {
      chain = null;
      return null;
    }
    const hasFlow = Boolean(d.flows.deposit || d.flows.withdraw || d.securitiesIn || d.securitiesOut);
    if (d.nav === null) {
      if (lastValued === null || hasFlow) chain = null;
      pending = true;
      return null;
    }
    // Over a gap without external flows the ratio of the two known values is the subperiod return.
    if (pending) {
      if (hasFlow || lastValued === null || lastValued < 0 || (lastValued === 0 && d.nav !== 0)) chain = null;
      else if (lastValued > 0) {
        chain *= d.nav / lastValued;
        exposure = true;
      }
    } else if (d.rate !== null) {
      exposure = true;
      chain *= 1 + d.rate;
    } else if (!(d.nav === 0 && d.previousNav === 0 && d.pnl === 0)) chain = null;
    lastValued = d.nav;
    pending = false;
    return exposure && chain !== null ? chain - 1 : null;
  });
  const flows: [string,number][] = days.map(d => [d.date,-netFlow(d)]);
  const profit = clean ? money(closing - opening - net) : null;
  const capital = clean ? timeWeightedCapital(opening, days[0].date, days[days.length - 1].date,
    flows.map(([date, flow]) => [date, -flow])) : null;
  if (clean) flows.push([addDays(days[0].date,-1),-opening], [days[days.length-1].date,closing]);
  return { opening, closing, net, profit, capital, capitalReturn: returnOnCapital(profit, capital),
    twr: series.at(-1) ?? null, series, irr: clean ? xirr(flows) : null };
}
