import { addDays, holdingFromQuote, type Day, type Holding, type Import, type Market } from './ledger';
import { money } from './period';
import { amountInRubles, currencyCode, rateInRubles } from './currency';

export interface BrokerDay {
  nav: number | null;
  cash: number;
  foreignCash?: Record<string, number>;
  missing: number;
  stale: number;
  valued?: number;
  valuedScope?: string;
  indicativeNav?: number;
  holdings?: Holding[];
  source: 'broker' | 'estimate';
}

/** Rebuild the suffix covered by known operations from the broker's closing balances. */
export function replayBrokerHistory(account: Import, market: Market, days: Day[], holdingDate: string) {
  const values = new Map<string, BrokerDay>();
  const {broker} = account;
  const anchor = account.asOf.slice(0, 10);
  if (account.account.id === 'demo' || account.account.closed) return values;
  if (days.at(-1)?.date !== anchor) return values;
  const currencies = (broker.currencies ?? []).filter(currency => currency.quantity !== 0);
  const brokerFx = currencies.every(currency => currency.rubValue !== null)
    ? currencies.reduce((total, currency) => total + (currency.rubValue ?? 0), 0) : null;
  const openingCash = broker.cash ?? (currencies.length && broker.cashValue != null && brokerFx !== null
    ? money(broker.cashValue - brokerFx) : null);
  if (openingCash === null) return values;
  const fx = new Map<string, number>();
  for (const {code, quantity} of currencies) {
    const key = currencyCode(code) ?? code;
    fx.set(key, (fx.get(key) ?? 0) + quantity);
  }
  const snapshotFx = new Map(fx);
  const quantities = new Map(Object.entries(broker.positions).filter(([, quantity]) => quantity !== 0));
  const splitEvents = new Map<string, {ticker: string; ratio: number}[]>();
  const quoteIndices = new Map<string, number>();
  for (const [ticker, instrument] of Object.entries(market.instruments)) {
    quoteIndices.set(ticker, instrument.prices.length - 1);
    for (const split of instrument.splits) {
      const events = splitEvents.get(split.date) ?? [];
      events.push({ticker, ratio: split.ratio});
      splitEvents.set(split.date, events);
    }
  }

  function holdings(date: string): Holding[] {
    return Array.from(quantities, ([ticker, quantity]) => {
      const instrument = market.instruments[ticker];
      let index = quoteIndices.get(ticker) ?? -1;
      while (instrument && index >= 0 && instrument.prices[index][0] > date) index--;
      quoteIndices.set(ticker, index);
      return holdingFromQuote(ticker, quantity, date, instrument, instrument?.prices[index], market.fx);
    });
  }

  let cash = openingCash;
  const adjust = (ticker: string, amount: number) => {
    const quantity = (quantities.get(ticker) ?? 0) + amount;
    if (Math.abs(quantity) < 1e-8) quantities.delete(ticker);
    else quantities.set(ticker, quantity);
  };

  for (let index = days.length - 1; index > 0; index--) {
    const day = days[index];
    const prior = days[index - 1];
    if (hasUnknownFlow(day, market.fx) || day.operations.some(op => op.type === 'redeem' && !op.quantity)) break;

    for (const op of day.operations.slice().reverse()) {
      if (op.type === 'buy' || op.type === 'transfer_in') adjust(op.ticker, -op.quantity);
      if (op.type === 'sell' || op.type === 'transfer_out' || op.type === 'redeem') adjust(op.ticker, op.quantity);
    }
    for (const {ticker, ratio} of splitEvents.get(day.date) ?? []) {
      const quantity = quantities.get(ticker);
      if (quantity !== undefined) quantities.set(ticker, quantity / ratio);
    }
    if (Array.from(quantities.values()).some(quantity => quantity < 0)) break;
    cash = money(cash - (day.cash - prior.cash));
    const before = prior.foreignCash ?? {};
    const after = day.foreignCash ?? {};
    for (const code of Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))) {
      const quantity = (fx.get(code) ?? 0) - (after[code] ?? 0) + (before[code] ?? 0);
      if (Math.abs(quantity) < 1e-8) fx.delete(code);
      else fx.set(code, quantity);
    }
    const priced = holdings(prior.date);
    const nearSnapshot = prior.date >= addDays(anchor, -7);
    const missingFx: string[] = [];
    const carried: number[] = [];
    if (broker.foreign && !currencies.length) missingFx.push('валюта');
    let foreignValue = 0;
    for (const [code, quantity] of Array.from(fx)) {
      const rate = rateInRubles(market.fx, prior.date, code);
      if (rate === null) {
        missingFx.push(code);
        if (nearSnapshot && snapshotFx.get(code) === quantity) {
          const balances = currencies.filter(currency => (currencyCode(currency.code) ?? currency.code) === code);
          if (balances.length && balances.every(currency => currency.rubValue !== null)) {
            carried.push(balances.reduce((sum, currency) => sum + (currency.rubValue ?? 0), 0));
          }
        }
      }
      else foreignValue += quantity * rate;
    }
    const missing = priced.filter(position => position.value === null).length + missingFx.length;
    const stale = priced.filter(position => position.stale).length;
    const valued = money(cash + foreignValue + priced.reduce((sum, position) => sum + (position.stale ? 0 : position.value ?? 0), 0));
    const nav = missing || stale ? null : valued;
    for (const position of priced) {
      if (!nearSnapshot || (!position.stale && position.value !== null)) continue;
      const {ticker, quantity} = position;
      if (Math.abs(quantity - (broker.positions[ticker] ?? 0)) > 1e-8 ||
        market.instruments[ticker]?.splits.some(split => split.date > prior.date && split.date <= anchor)) continue;
      if ((position.instrument?.kind === 'bond' || ticker.startsWith('SU')) && !broker.pricesIncludeNkd) continue;
      const price = broker.prices?.[ticker];
      if (price && price > 0) carried.push(price * quantity);
    }
    const unresolved = missingFx.length + priced.filter(position => position.stale || position.value === null).length;
    // A snapshot price is a short indicative mark. It never enters historical P/L or returns.
    const indicativeNav = nav === null && unresolved === carried.length
      ? money(valued + carried.reduce((sum, value) => sum + value, 0)) : undefined;
    const valuedScope = nav !== null ? undefined : JSON.stringify(
      [...missingFx, ...priced.filter(position => position.stale || position.value === null).map(position => position.ticker)].sort());
    values.set(prior.date, {nav, cash, foreignCash: Object.fromEntries(fx), missing, stale, valued, valuedScope, indicativeNav, source: 'estimate',
      holdings: prior.date === holdingDate ? priced : undefined});
  }
  return values;
}

export function snapshotDay(date: string, nav: number, cash: number | null): Day {
  return {
    date, cash: cash ?? 0, priced: nav, nav, source: 'broker', returnBreak: true,
    pnl: null, rate: null, previousNav: null, issues: 0, missing: 0, stale: 0,
    securitiesIn: 0, securitiesOut: 0, operations: [],
    flows: {deposit: 0, withdraw: 0, dividend: 0, coupon: 0, interest: 0, tax: 0, fee: 0},
  };
}

export function hasUnknownFlow(day: Day, fx?: Market['fx']) {
  return day.operations.some(op => op.type === 'unmapped' || (op.type === 'exchange' && (!op.counterCurrency || !op.counterAmount)) ||
    ((op.type === 'deposit' || op.type === 'withdraw' || (op.type === 'dividend' && op.code === 'DIV_EXT')) &&
      op.currency && amountInRubles(op, fx) === null)) ||
    day.operations.some(op => (op.type === 'transfer_in' || op.type === 'transfer_out') && !op.amount &&
      (op.type === 'transfer_in' ? day.securitiesIn === 0 : day.securitiesOut === 0));
}
