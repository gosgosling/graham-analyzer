import { amountInRubles, currencyCode, isRubles, rateInRubles } from './currency';

export const OPERATION_LABELS = {
  deposit: 'Пополнение', withdraw: 'Вывод', buy: 'Покупка', sell: 'Продажа',
  dividend: 'Дивиденды', coupon: 'Купон', interest: 'Проценты', tax: 'Налог', fee: 'Комиссия',
  transfer_in: 'Ввод бумаг', transfer_out: 'Вывод бумаг', redeem: 'Погашение облигации',
  amortization: 'Амортизация', unmapped: 'Требует сверки',
  exchange: 'Обмен валюты',
} as const;

export type Kind = keyof typeof OPERATION_LABELS;
export interface Operation {
  tradeId?: string;
  transferRef?: string;
  internal?: boolean;
  accountName?: string;
  id: string;
  date: string;
  time: string;
  type: Kind;
  ticker: string;
  quantity: number;
  amount: number;
  currency?: string;
  counterCurrency?: string;
  counterAmount?: number;
  note: string;
  code: string;
}

export type Point = [string, number];
export interface Instrument {
  id: number | null;
  name: string;
  sector: string | null;
  issuer: string;
  logoUrl?: string | null;
  prices: Point[];
  splits: { date: string; ratio: number }[];
  accruals?: Record<string,number>;
  exchangeAccruals?: Record<string,number>;
  country?: string;
  currency?: string;
  priceCurrency?: string;
  source?: string;
  kind?: string;
}
export interface Market {
  instruments: Record<string, Instrument>;
  benchmarks: Partial<Record<'MCFTR' | 'RUSFARIND', Point[]>>;
  fx?: Record<string, Point[]>;
}
export const EMPTY_MARKET: Market = { instruments: {}, benchmarks: {} };

export interface Account {
  id: string;
  name: string;
  closed: boolean;
  openedOn?: string;
  closedOn?: string;
}
export interface Import {
  source?: "report";
  localSync?: boolean;
  snapshots?: { date: string; total: number; cash: number | null }[];
  calendar?: {ticker:string; date:string; amount:number; kind:string}[];
  account: Account;
  operations: Operation[];
  instruments: Market['instruments'];
  asOf: string;
  broker: { fifoCosts?: Record<string, number>; averageCosts?: Record<string, number>; cashValue?: number | null; pricesIncludeNkd?: boolean; currencies?: {code:string;quantity:number;rubValue:number|null}[]; prices?: Record<string, number>; total?: number | null; cash: number | null; positions: Record<string, number>; foreign: boolean };
  notices: string[];
}

export interface Holding {
  ticker: string;
  instrument: Instrument | undefined;
  quantity: number;
  price: number | null;
  quoteDate: string | null;
  value: number | null;
  stale: boolean;
}
interface Flows {
  deposit: number;
  withdraw: number;
  dividend: number;
  coupon: number;
  interest: number;
  tax: number;
  fee: number;
}
export interface Day {
  source?: 'broker' | 'estimate';
  indicativeNav?: number;
  returnBreak?: boolean;
  valued?: number;
  valuedScope?: string;
  valuedFlows?: {inflow: number; outflow: number};
  inTransit?: number;
  date: string;
  cash: number;
  foreignCash?: Record<string, number>;
  priced: number;
  nav: number | null;
  previousNav: number | null;
  pnl: number | null;
  rate: number | null;
  issues: number;
  missing: number;
  stale: number;
  securitiesIn: number;
  securitiesOut: number;
  flows: Flows;
  operations: Operation[];
}
export interface Ledger {
  days: Day[];
  positions: Holding[];
}

const DAY = 86_400_000;
const EPS = 1e-8;
const amount = (value: number) => Math.round(value * 100) / 100;
export const blankFlows = (): Flows => ({
  deposit: 0, withdraw: 0, dividend: 0, coupon: 0, interest: 0, tax: 0, fee: 0,
});

export function moscowDay(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return ['year', 'month', 'day'].map(part => parts.find(item => item.type === part)?.value).join('-');
}

export function addDays(day: string, change: number): string {
  return new Date(Date.parse(day) + change * DAY).toISOString().slice(0, 10);
}

function age(day: string, previous: string): number {
  return day === previous ? 0 : (Date.parse(day) - Date.parse(previous)) / DAY;
}

function cursor(points: Point[]) {
  let index = 0;
  let latest: Point | undefined;
  return (day: string) => {
    while (index < points.length && points[index][0] <= day) latest = points[index++];
    return latest;
  };
}

export function holdingFromQuote(ticker: string, quantity: number, date: string,
  instrument: Instrument | undefined, quote: Point | undefined, fx?: Market['fx']): Holding {
  // A last trading price may precede a split. Express it in the day's units.
  const factor = quote ? (instrument?.splits ?? []).reduce((result, split) => (
    quote[0] < split.date && split.date <= date ? result * split.ratio : result
  ), 1) : 1;
  const accrued = instrument?.kind === 'bond' ? instrument.accruals?.[date] ??
    (quote && age(date, quote[0]) <= 3 ? instrument.exchangeAccruals?.[quote[0]] : undefined) : 0;
  const rate = rateInRubles(fx, date, instrument?.priceCurrency);
  const price = quote && accrued != null && rate !== null ? (quote[1] / factor + accrued) * rate : null;
  return {ticker, instrument, quantity, price, quoteDate: quote?.[0] ?? null,
    value: price === null ? null : amount(quantity * price), stale: !!quote && age(date, quote[0]) > 7};
}

export function buildLedger(operations: Operation[], market: Market, till: string): Ledger {
  const days: Day[] = [];
  let positions: Holding[] = [];
  if (!operations.length || operations[0].date > till) return { days, positions };

  const records = new Map<string, Operation[]>();
  for (const op of operations) {
    const rows = records.get(op.date) ?? [];
    rows.push(op);
    records.set(op.date, rows);
  }
  const lookup = new Map(Object.entries(market.instruments).map(([ticker, item]) => [
    ticker, cursor(item.prices),
  ]));
  const splits = new Map<string, { ticker: string; ratio: number }[]>();
  for (const [ticker, item] of Object.entries(market.instruments)) {
    for (const split of item.splits) {
      const row = splits.get(split.date) ?? [];
      row.push({ ticker, ratio: split.ratio });
      splits.set(split.date, row);
    }
  }

  const shares = new Map<string, number>();
  const foreignCash = new Map<string, number>();
  let cash = 0;
  let last: number | null = 0;
  let issues = 0;

  const holding = (ticker: string, quantity: number, date: string) =>
    holdingFromQuote(ticker, quantity, date, market.instruments[ticker], lookup.get(ticker)?.(date), market.fx);
  const changeCash = (currency: string | undefined, value: number) => {
    if (isRubles(currency)) cash += value;
    else {
      const code = currencyCode(currency!) ?? currency!;
      const quantity = (foreignCash.get(code) ?? 0) + value;
      if (Math.abs(quantity) <= EPS) foreignCash.delete(code);
      else foreignCash.set(code, quantity);
    }
  };

  for (let date = operations[0].date; date <= till; date = addDays(date, 1)) {
    for (const split of splits.get(date) ?? []) {
      const current = shares.get(split.ticker);
      if (current) shares.set(split.ticker, current * split.ratio);
    }
    const flows = blankFlows();
    const rows = records.get(date) ?? [];
    let securitiesIn = 0;
    let securitiesOut = 0;
    for (const op of rows) {
      const size = shares.get(op.ticker) ?? 0;
      const rubles = amountInRubles(op, market.fx);
      switch (op.type) {
        case 'buy':
        case 'sell': {
          const direction = op.type === 'buy' ? 1 : -1;
          shares.set(op.ticker, size + direction * op.quantity);
          changeCash(op.currency, -direction * op.amount);
          break;
        }
        case 'exchange': {
          if (!op.counterCurrency || !op.counterAmount) { issues++; break; }
          changeCash(op.currency, op.amount);
          changeCash(op.counterCurrency, op.counterAmount);
          break;
        }
        case 'transfer_in':
        case 'transfer_out': {
          const direction = op.type === 'transfer_in' ? 1 : -1;
          const quote = holding(op.ticker, op.quantity, date);
          const value = op.amount ? rubles : !quote.stale ? quote.value : null;
          shares.set(op.ticker, size + direction * op.quantity);
          if (value === null) issues++;
          else if (direction > 0) securitiesIn += value;
          else securitiesOut += value;
          break;
        }
        case 'redeem':
          shares.delete(op.ticker);
          changeCash(op.currency, op.amount);
          break;
        case 'amortization':
          changeCash(op.currency, op.amount);
          break;
        case 'dividend':
          flows.dividend += rubles ?? 0;
          if (op.code === 'DIV_EXT') {
            // The payout went directly to a bank card, outside this brokerage account.
            if (rubles === null) issues++;
            flows.withdraw += rubles ?? 0;
          } else {
            changeCash(op.currency, op.amount);
          }
          break;
        case 'deposit':
        case 'coupon':
        case 'interest':
          changeCash(op.currency, op.amount);
          if (op.type === 'deposit' && rubles === null) issues++;
          flows[op.type] += rubles ?? 0;
          break;
        case 'withdraw':
        case 'tax':
        case 'fee':
          changeCash(op.currency, -op.amount);
          if (op.type === 'withdraw' && rubles === null) issues++;
          flows[op.type] += rubles ?? 0;
          break;
        case 'unmapped':
          issues++;
          break;
        default:
          break;
      }
    }
    cash = amount(cash);
    const open = Array.from(shares).filter(([, quantity]) => Math.abs(quantity) > EPS);
    positions = open.map(([ticker, quantity]) => holding(ticker, quantity, date));
    let foreignValue = 0;
    const unknownCurrencies: string[] = [];
    for (const [currency, quantity] of Array.from(foreignCash)) {
      const rate = rateInRubles(market.fx, date, currency);
      if (rate === null) unknownCurrencies.push(currency);
      else foreignValue += quantity * rate;
    }
    const missing = positions.filter(position => position.value === null).length + unknownCurrencies.length;
    const stale = positions.filter(position => position.stale).length;
    const priced = amount(cash + foreignValue + positions.reduce((sum, item) => sum + (item.value ?? 0), 0));
    const incomplete = issues + (positions.some(position => position.quantity < 0) ? 1 : 0);
    const nav = incomplete || missing || stale ? null : priced;
    const valued = !incomplete && nav === null ?
      amount(cash + foreignValue + positions.reduce((sum, item) => sum + (item.stale ? 0 : item.value ?? 0), 0)) : undefined;
    const valuedScope = valued === undefined ? undefined : JSON.stringify(
      [...unknownCurrencies, ...positions.filter(position => position.stale || position.value === null).map(position => position.ticker)].sort());
    const inflow = flows.deposit + securitiesIn;
    const outflow = flows.withdraw + securitiesOut;
    const pnl = nav === null || last === null ? null : amount(nav - last - inflow + outflow);
    // Cash-flow timing convention for reconstructed daily closes.
    const base = last === null ? 0 : last + inflow;
    const rate = nav === null || last === null || base <= 0 ? null : (nav + outflow) / base - 1;
    days.push({
      date, nav, valued, valuedScope, previousNav: last, priced, cash, pnl, rate, flows, securitiesIn, securitiesOut,
      operations: rows, issues: incomplete, missing, stale, foreignCash: foreignCash.size ? Object.fromEntries(foreignCash) : undefined,
    });
    last = nav;
  }
  return { days, positions };
}

export interface ReturnPoint {
  date: string;
  portfolio: number | null;
  fragment?: number | null;
  MCFTR: number | null;
  RUSFARIND: number | null;
}

export function compareReturns(days: Day[], market: Market): ReturnPoint[] {
  const stockIndex = cursor(market.benchmarks.MCFTR ?? []);
  const moneyMarket = cursor(market.benchmarks.RUSFARIND ?? []);
  let chain: number | null = days[0]?.nav && days[0].nav > 0 ? 1 : null;
  const start = days[0]?.date;
  const indexValue = (quote: Point | undefined, day: string) => (
    quote && age(day, quote[0]) <= 7 && quote[1] > 0 ? quote[1] : null
  );
  const stockBase = start ? indexValue(stockIndex(start), start) : null;
  const cashBase = start ? indexValue(moneyMarket(start), start) : null;
  return days.map((day, i) => {
    if (i && chain !== null) {
      // A completely empty day before the next contribution has zero exposure.
      const empty = days[i - 1].nav === 0 && day.nav === 0 && day.pnl === 0;
      chain = day.rate === null ? (empty ? chain : null) : chain * (1 + day.rate);
    }
    const stock = indexValue(stockIndex(day.date), day.date);
    const money = indexValue(moneyMarket(day.date), day.date);
    return {
      date: day.date,
      portfolio: chain === null ? null : chain - 1,
      MCFTR: stock === null || stockBase === null ? null : stock / stockBase - 1,
      RUSFARIND: money === null || cashBase === null ? null : money / cashBase - 1,
    };
  });
}
