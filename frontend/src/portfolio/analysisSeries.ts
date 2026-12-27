import { addDays, type Day, type Market } from './ledger';
import { netFlow, periodMetrics, returnOnCapital } from './period';
import { hasUnknownFlow } from './brokerHistory';

export function capitalComparison(days: Day[], market: Market, start: string, opening: number | null,
  indexCapital = opening) {
  function growth(quotes: NonNullable<Market['benchmarks']['MCFTR']>) {
    let cursor = 0;
    let latest: typeof quotes[number] | undefined;
    function quote(date: string) {
      while (cursor < quotes.length && quotes[cursor][0] <= date) latest = quotes[cursor++];
      return latest && latest[0] >= addDays(date, -10) && latest[1] > 0 ? latest[1] : null;
    }
    const base = quote(addDays(start, -1));
    return (date: string) => {
      const current = quote(date);
      return {base, current, quoteDate: current !== null ? latest?.[0] : undefined, growth: base !== null && current !== null ? current / base - 1 : null};
    };
  }
  const index = growth(market.benchmarks.MCFTR ?? []);
  const cash = growth(market.benchmarks.RUSFARIND ?? []);
  let net = 0;
  let weightedOffset = 0;
  let units: number | null = null;
  let previousClose: number | null = null;
  let knownFlows = true;
  let knownPortfolio = true;
  return days.map(day => {
    const {base, current, quoteDate, growth: indexGrowth} = index(day.date);
    if (day === days[0]) {
      units = indexCapital === 0 ? 0 : base !== null && indexCapital !== null ? indexCapital / base : null;
      previousClose = base;
    }
    const elapsed = (Date.parse(day.date) - Date.parse(start)) / 86_400_000;
    const flow = netFlow(day);
    net += flow;
    weightedOffset += flow * elapsed;
    const funding = net - weightedOffset / (elapsed + 1);
    knownFlows &&= !hasUnknownFlow(day, market.fx);
    knownPortfolio &&= !day.issues && !day.returnBreak;
    const incoming = day.flows.deposit + day.securitiesIn;
    const outgoing = day.flows.withdraw + day.securitiesOut;
    const entry = previousClose ?? current;
    if (!knownFlows || (incoming && !entry) || (outgoing && !current)) units = null;
    if (units !== null) {
      if (incoming && entry) units += incoming / entry;
      if (outgoing && current) units -= outgoing / current;
      if (units < -1e-8) units = null;
      else if (units < 0) units = 0;
    }
    previousClose = current;
    const matchedIndexValue = current !== null && units !== null ? units * current : null;
    const matchedIndexProfit = indexCapital !== null && matchedIndexValue !== null ? matchedIndexValue - indexCapital - net : null;
    const economicProfit = knownPortfolio && opening !== null && day.nav !== null ? day.nav - opening - net : null;
    return {
      indexGrowth, indexDate: quoteDate,
      cashGrowth: cash(day.date).growth,
      indexValue: indexGrowth !== null && indexCapital !== null && indexCapital > 0 ? indexCapital * (1 + indexGrowth) : null,
      portfolioReturn: returnOnCapital(economicProfit, opening === null ? null : opening + funding),
      matchedIndexValue,
      matchedIndexProfit,
      matchedIndexReturn: returnOnCapital(matchedIndexProfit, indexCapital === null ? null : indexCapital + funding),
      economicProfit,
    };
  });
}

export function benchmarkComparison(days: Day[], market: Market, start: string, matchFlows: boolean, manualAmount: string) {
  const metrics = periodMetrics(days);
  const opening = days[0]?.date === start ? metrics.opening : null;
  const manual = opening === null || opening < 0 || (opening === 0 && !matchFlows);
  const input = Number(manualAmount);
  const indexCapital = manual ? Number.isFinite(input) && input > 0 ? input : null : opening;
  const series = capitalComparison(days, market, start, opening, indexCapital);
  const points = series.map((item, index) => ({
    date: days[index].date,
    portfolioValue: days[index].nav,
    indexDate: item.indexDate,
    portfolioProfit: item.economicProfit,
    portfolioReturn: item.portfolioReturn,
    portfolioTwr: metrics.series[index],
    indexValue: matchFlows ? item.matchedIndexValue : item.indexValue,
    indexProfit: matchFlows ? item.matchedIndexProfit : item.indexValue !== null && indexCapital !== null ? item.indexValue - indexCapital : null,
    indexReturn: matchFlows ? item.matchedIndexReturn : item.indexGrowth,
    indexTwr: item.indexGrowth,
    cashGrowth: item.cashGrowth,
  }));
  return {points, manual, indexCapital, hasQuotes: series.some(item => item.indexGrowth !== null || item.matchedIndexValue !== null)};
}

export type BenchmarkPoint = ReturnType<typeof benchmarkComparison>['points'][number];

export function benchmarkDifference(portfolio: number | null | undefined, index: number | null | undefined) {
  return portfolio == null || index == null ? null : portfolio - index;
}

export function partialValuations(days: Day[]) {
  return days.map(day => day.nav === null ? day.valued ?? null : null);
}

export function indicativeSeries(days: Day[]) {
  return days.map((day, index) => {
    if (day.nav === null) return day.indicativeNav ?? null;
    const adjacent = [days[index - 1], days[index + 1]];
    return adjacent.some((row, offset) => row?.indicativeNav !== undefined &&
      row.date === addDays(day.date, offset === 0 ? -1 : 1)) ? day.nav : null;
  });
}

function samePartialScope(previous: Day, day: Day) {
  return previous.valuedScope === day.valuedScope && previous.date === addDays(day.date, -1);
}

// Two alternating lines preserve every segment and leave a break at each change of coverage.
function partialLines(days: Day[], values: (number | null)[]) {
  let lane = 0;
  return values.map((value, index): [number | null, number | null] => {
    if (value === null) return [null, null];
    if (index && !samePartialScope(days[index - 1], days[index])) lane = 1 - lane;
    return lane === 0 ? [value, null] : [null, value];
  });
}

export function partialReturns(days: Day[], values = partialValuations(days)) {
  let factor = 1;
  const series = days.map((day, index) => {
    const previous = days[index - 1];
    const before = values[index - 1];
    const after = values[index];
    const flows = day.valuedFlows;
    if (before == null || after === null || !flows || !samePartialScope(previous, day) ||
      before + flows.inflow <= 0 || after + flows.outflow < 0) {
      factor = 1;
      return null;
    }
    factor *= (after + flows.outflow) / (before + flows.inflow);
    return factor - 1;
  });
  for (let index = series.length - 1; index > 0; index--) {
    if (series[index] !== null && series[index - 1] === null &&
      (series[index - 2] == null || !samePartialScope(days[index - 2], days[index - 1]))) series[index - 1] = 0;
  }
  return series;
}

export function partialChartSeries(days: Day[]) {
  const values = partialValuations(days);
  const valuations = partialLines(days, values.map((value, index) => days[index].indicativeNav === undefined ? value : null));
  const returns = partialLines(days, partialReturns(days, values));
  return days.map((_, index) => ({
    valued: valuations[index][0],
    valuedAlternate: valuations[index][1],
    valuedReturn: returns[index][0],
    valuedReturnAlternate: returns[index][1],
  }));
}

export function monthlyReturns(days:Day[]) {
  const groups = new Map<string,Day[]>();
  for (const day of days) {
    const key=day.date.slice(0,7);
    const group=groups.get(key) ?? [];
    group.push(day);groups.set(key,group);
  }
  return Array.from(groups,([date,rows])=>({date,rate:periodMetrics(rows).capitalReturn}));
}

export function returnFragments(days: Day[], whole: (number | null)[]) {
  let factor = 1;
  return days.map((day, index) => {
    if (day.rate === null) {
      factor = 1;
      return null;
    }
    factor *= 1 + day.rate;
    return whole[index] === null ? factor - 1 : null;
  });
}
