import { xirr, money, returnOnCapital } from './period';
import { accountLedger } from './accounts';
import { addDays, holdingFromQuote, type Holding, type Import, type Market } from './ledger';
import { isSaleTax } from './taxReserve';
import { positionResult } from './positionResult';
import { amountInRubles } from './currency';

type Result = ReturnType<typeof positionResult>;

export function openGain(result: Result, price: number | null) {
  if (!result.complete) return null;
  if (!result.quantity) return 0;
  return price === null ? null : money(result.quantity * price - result.cost);
}

function valueAt(ticker: string, quantity: number, market: Market, date: string) {
  if (Math.abs(quantity) < 1e-8) return 0;
  const instrument = market.instruments[ticker];
  const prices = instrument?.prices ?? [];
  let index = prices.length - 1;
  while (index >= 0 && prices[index][0] > date) index--;
  const quote = prices[index];
  const holding = holdingFromQuote(ticker, quantity, date, instrument, quote, market.fx);
  return holding.stale ? null : holding.value;
}

function openingQuantity(accounts: Import[], ticker: string, market: Market, openingDay: string, day: string) {
  if (!accounts.every(account => account.account.id !== 'demo' && account.asOf.slice(0, 10) === day)) return null;
  const splits = (market.instruments[ticker]?.splits ?? []).filter(split => split.date > openingDay && split.date <= day)
    .sort((a, b) => b.date.localeCompare(a.date));
  let total = 0;
  for (const account of accounts) {
    let quantity = account.broker.positions[ticker] ?? 0;
    let nextSplit = 0;
    for (const op of account.operations.slice().reverse()) {
      if (op.date <= openingDay) break;
      while (splits[nextSplit]?.date > op.date) quantity /= splits[nextSplit++].ratio;
      if (op.type === 'unmapped' || (op.type === 'redeem' && !op.quantity)) return null;
      if (op.type === 'buy' || op.type === 'transfer_in') quantity -= op.quantity;
      else if (op.type === 'sell' || op.type === 'redeem' || op.type === 'transfer_out') quantity += op.quantity;
      if (quantity < -1e-6) return null;
    }
    while (splits[nextSplit]) quantity /= splits[nextSplit++].ratio;
    if (account.account.openedOn && account.account.openedOn > openingDay && Math.abs(quantity) > 1e-6) return null;
    total += quantity;
  }
  return total;
}

export function investmentRows(accounts: Import[], market: Market, day: string, positions: Holding[], start?: string) {
  const openingDay = addDays(start ?? day, -1);
  const opening = start ? accountLedger(accounts, market, openingDay).positions : [];
  const byTicker = new Map(positions.map(p => [p.ticker, p]));
  const openingByTicker = new Map(opening.map(p => [p.ticker, p]));
  const sources = new Map<string, Import[]>();
  let accountCharges = 0;
  let unknown = false;
  for (const account of accounts) {
    const groups = new Map<string, Import>();
    for (const op of account.operations) {
      if (op.date > day) break;
      if (!op.ticker) {
        if (!start || op.date > openingDay) {
          if (op.type === 'fee' || op.type === 'tax') {
            const amount = amountInRubles(op, market.fx);
            if (amount === null) unknown = true;
            else accountCharges += amount;
          }
          if (op.type === 'unmapped') unknown = true;
        }
        continue;
      }
      let group = groups.get(op.ticker);
      if (!group) {
        group = { ...account, operations: [] };
        groups.set(op.ticker, group);
      }
      group.operations.push(op);
    }
    const brokerTickers = account.asOf.slice(0, 10) === day ? Object.keys(account.broker.positions) : [];
    const tickers = new Set([...Array.from(groups.keys()), ...brokerTickers]);
    for (const ticker of Array.from(tickers)) {
      const group = groups.get(ticker) ?? { ...account, operations: [] };
      const list = sources.get(ticker) ?? [];
      list.push(group);
      sources.set(ticker, list);
    }
  }
  const rows = Array.from(sources).map(([ticker, scoped]) => {
    const instrument = market.instruments[ticker];
    const holding = byTicker.get(ticker);
    const quote = holding && !holding.stale ? holding.price : null;
    const r = positionResult(scoped, ticker, instrument, day, market.fx);
    const brokerPositions = scoped.filter(account => account.asOf.slice(0, 10) === day && account.broker.positions[ticker]);
    const latestCost = (basis: 'fifoCosts' | 'averageCosts') => holding && brokerPositions.length &&
      Math.abs(brokerPositions.reduce((sum, account) => sum + account.broker.positions[ticker], 0) - holding.quantity) < 1e-6 &&
      brokerPositions.every(account => account.broker[basis]?.[ticker] != null)
      ? money(brokerPositions.reduce((sum, account) => sum + (account.broker[basis]?.[ticker] ?? 0), 0)) : null;
    const fifoCost = latestCost('fifoCosts');
    const averageCost = latestCost('averageCosts');
    const brokerCost = fifoCost ?? averageCost;
    const usesAverageCost = brokerCost !== null && fifoCost === null;
    const reconstructedCost = holding?.quantity && r.complete && Math.abs(holding.quantity - r.quantity) < 1e-6
      ? r.cost : null;
    const invested = reconstructedCost ?? brokerCost;
    const fifoBasis = fifoCost ?? reconstructedCost;
    const base = start ? positionResult(scoped, ticker, instrument, openingDay, market.fx) : null;
    const old = openingByTicker.get(ticker);
    const openingGain = base ? openGain(base, old && !old.stale ? old.price : null) : 0;
    const proceeds = money(r.proceeds - (base?.proceeds ?? 0));
    const soldCost = money(r.soldCost - (base?.soldCost ?? 0));
    const realized = r.complete && (!base || base.complete) ? money(proceeds - soldCost) : null;
    const dividends = money(r.dividends - (base?.dividends ?? 0));
    const coupons = money(r.coupons - (base?.coupons ?? 0));
    const payouts = money(dividends + coupons);
    const fees = money(r.fees - (base?.fees ?? 0));
    const taxes = money(r.taxes - (base?.taxes ?? 0));
    const result = economicResult(realized, openGain(r, quote), openingGain, payouts, fees, taxes);
    const allOperations = scoped.flatMap(account => account.operations.map(op => ({
      ...op, accountName: account.account.name, accountId: account.account.id,
    }))).sort((a, b) => a.time.localeCompare(b.time));
    const operations = start ? allOperations.filter(op => op.date >= start) : allOperations;
    const saleTaxes = operations.filter(isSaleTax).map(op => amountInRubles(op, market.fx));
    const withheldOnSales = !saleTaxes.length || saleTaxes.includes(null) ? null :
      money(saleTaxes.reduce<number>((sum, value) => sum + (value ?? 0), 0));
    const lastPositionOperation = [...allOperations].reverse().find(op =>
      op.type === 'buy' || op.type === 'sell' || op.type === 'redeem' || op.type === 'transfer_in' || op.type === 'transfer_out');
    const closed = !holding?.quantity && operations.length > 0 &&
      (lastPositionOperation?.type === 'sell' || lastPositionOperation?.type === 'redeem') ? lastPositionOperation.date : null;
    const openingUnits = start ? openingQuantity(scoped, ticker, market, openingDay, day) ??
      (base?.complete ? base.quantity : null) : r.complete ? 0 : null;
    const priorValue = openingUnits === null ? null : valueAt(ticker, openingUnits, market, openingDay);
    const currentValue = holding?.quantity ? holding.stale ? null : holding.value :
      closed || (r.complete && !r.quantity) ? 0 : null;
    const flows: [string, number][] = [];
    let cashIncome = 0;
    let flowsKnown = true;
    for (const op of operations) {
      const transfer = op.type === 'transfer_in' || op.type === 'transfer_out';
      const amount = transfer && !op.amount ? valueAt(ticker, op.quantity, market, op.date) : amountInRubles(op, market.fx);
      if (op.type === 'unmapped' || amount === null) { flowsKnown = false; continue; }
      if (op.type === 'buy' || op.type === 'transfer_in') flows.push([op.date, amount]);
      if (['sell', 'redeem', 'amortization', 'transfer_out'].includes(op.type)) flows.push([op.date, -amount]);
      if (['dividend', 'coupon'].includes(op.type)) cashIncome += amount;
      if (['fee', 'tax'].includes(op.type)) cashIncome -= amount;
    }
    const tradingFlows = flows.reduce((sum, [, value]) => sum + value, 0);
    const valuationProfit = flowsKnown && priorValue !== null && currentValue !== null ?
      money(currentValue - priorValue - tradingFlows + cashIncome) : null;
    const total = valuationProfit ?? result.total;
    const noSales = valuationProfit !== null && operations.every(op => op.type !== 'sell' && op.type !== 'redeem');
    const periodRealized = realized ?? (noSales ? 0 : null);
    const periodChange = result.change ?? (noSales ? money(valuationProfit - cashIncome) : null);
    const first = start ?? operations[0]?.date ?? day;
    // A security can be sold years before the end of the selected period.
    // Sales are proceeds, not withdrawals from a continuing portfolio.
    const additions = flowsKnown ? money(flows.reduce((sum, [,amount]) => sum + Math.max(0,amount), 0)) : null;
    const capital = priorValue !== null && additions !== null ? money(priorValue + additions) : null;
    const cashflows: [string,number][] = flows.map(([date, value]) => [date, -value]);
    for (const op of operations) {
      const amount = amountInRubles(op, market.fx);
      if (amount === null) continue;
      if (['tax', 'fee'].includes(op.type)) cashflows.push([op.date, -amount]);
      if (['dividend', 'coupon'].includes(op.type)) cashflows.push([op.date, amount]);
    }
    if (priorValue !== null) cashflows.push([addDays(first, -1), -priorValue]);
    if (currentValue !== null) cashflows.push([day, currentValue]);
    const returnRate = valuationProfit === null ? null : xirr(cashflows);
    return { ticker, instrument, holding, closed, quote, brokerCost, averageCost, fifoBasis, usesAverageCost, invested, inPeriod: !!holding || !!old || operations.length > 0,
      r, returnRate, capital, additions, currentValue, periodRate: returnOnCapital(valuationProfit, capital), priorValue, usedValuation: result.total === null && valuationProfit !== null,
      operations, withheldOnSales, dividends, coupons, start, day, realized: periodRealized, openingGain, proceeds, soldCost, payouts, fees, taxes,
      ...result, change: periodChange, total };
  }).sort((a,b) => (b.holding?.value ?? 0) - (a.holding?.value ?? 0) || a.ticker.localeCompare(b.ticker));
  const profit = unknown || rows.some(row => row.total === null) ? null :
    money(rows.reduce((sum, row) => sum + (row.total ?? 0), -accountCharges));
  const value = coverage(positions.map(position => position.stale ? null : position.value));
  return { rows, accountCharges, profit, value };
}
export type InvestmentRow = ReturnType<typeof investmentRows>['rows'][number];


function economicResult(realized: number | null, unrealized: number | null, openingGain: number | null,
  payouts: number, fees: number, taxes: number) {
  const change = unrealized === null || openingGain === null ? null : money(unrealized - openingGain);
  const total = change === null || realized === null ? null : money(change + realized + payouts - fees - taxes);
  return { unrealized, change, total };
}


export function coverage(values: (number | null)[]) {
  const known = values.filter((value): value is number => value !== null);
  return {
    value: known.length || !values.length ? money(known.reduce((sum, value) => sum + value, 0)) : null,
    known: known.length,
    count: values.length,
  };
}
