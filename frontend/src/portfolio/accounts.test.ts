import { accountLedger, brokerSum, brokerValuation, combinedHistory, comparablePerformance, snapshotPositions } from './accounts';
import { EMPTY_MARKET, type Import, type Operation } from './ledger';
import { positionResult } from './positionResult';
import { periodMetrics } from './period';
import { mergeBrokerSnapshots } from './storage';
import { partialReturns, partialValuations, returnFragments } from './analysisSeries';

const day = '2026-12-09';
const trade = (type: 'buy' | 'sell', amount: number): Operation => ({
  type, amount, id: type, date: day, time: day, ticker: 'A', quantity: 1, code: '', note: '',
});
const account = (id: string, operations: Operation[], quantity: number): Import => ({
  account: { id, name: id, closed: false }, operations, instruments: {}, notices: [], asOf: day,
  broker: { positions: { A: quantity }, cash: 20, foreign: false },
});

it('списывает FIFO на счёте продажи и объединяет рублёвые остатки и операции', () => {
  const accounts = [account('one', [trade('buy', 100)], 1), account('two', [trade('buy', 200),trade('sell', 250)], 0)];
  expect(positionResult(accounts, 'A', undefined, day)).toMatchObject({ complete: true, cost: 100, soldCost: 200, proceeds: 250 });
  const result = accountLedger(accounts, EMPTY_MARKET, day);
  expect(result.positions[0].quantity).toBe(1);
  expect(result.days[0].cash).toBe(-50);
  expect(new Set(result.days[0].operations.map(op => op.id)).size).toBe(3);
  expect(brokerSum(accounts, day, 'cash')).toBe(40);
  expect(brokerSum(accounts, day, 'total')).toBeNull();
  accounts[0].broker.prices = { A: 126 };
  expect(snapshotPositions(accounts, EMPTY_MARKET, day, [])).toMatchObject([{ticker: 'A', quantity: 1, value: 126}]);
});

it('ограничивает сводку общей датой и не суммирует снимки за разные дни', () => {
  const accounts = [account('one', [], 0), account('two', [trade('buy',100)], 1)];
  accounts[0].asOf = '2026-12-08';
  const combined = combinedHistory(accounts);
  expect(combined.lastDay).toBe('2026-12-08');
  expect(combined.operations).toEqual([]);
  expect(brokerSum(accounts, combined.lastDay, 'cash')).toBeNull();
});

it('показывает пробел в FIFO при продаже без истории покупок', () => {
  expect(positionResult([account('one',[trade('sell',100)],0)], 'A', undefined, day).complete).toBe(false);
});

it('восстанавливает итог снимка из двух валютных сумм без смешивания дат', () => {
  const item = account('one', [], 1);
  item.broker = {cash: 500, cashValue: 4000, total: 9000, foreign: true, positions: {A: 1}};
  expect(brokerValuation([item], day)).toEqual({total: 9000, cashValue: 4000, securities: 5000});
  expect(brokerValuation([item], '2026-12-08')).toEqual({total: null, cashValue: null, securities: null});
});

it('использует подтверждённую стоимость брокера даже без цены отдельной бумаги', () => {
  const item = account('one', [
    {...trade('buy', 100), id: 'contribution', type: 'deposit', ticker: '', amount: 120, quantity: 0},
    trade('buy', 100),
  ], 1);
  item.broker.total = 145;
  const ledger = accountLedger([item], EMPTY_MARKET, day);
  expect(ledger.days.at(-1)).toMatchObject({nav: 145, pnl: 25, missing: 1});
  expect(ledger.positions[0].value).toBeNull();
});

it('показывает общую стоимость пяти счетов и позднюю доходность после старого расхождения', () => {
  const old = '2026-12-05';
  const purchase = '2026-12-06';
  const previous = '2026-12-08';
  const flow = (date: string, type: 'deposit' | 'unmapped', amount: number): Operation =>
    ({...trade('buy', amount), id: type, date, time: date, type, quantity: 0, ticker: ''});
  const main = account('main', [flow(old, 'unmapped', 10), flow(purchase, 'deposit', 120),
    {...trade('buy', 100), date: purchase, time: purchase}], 1);
  main.broker = {...main.broker, cash: 30, total: 146};
  const other = [100, 200, 300, 400].map(value => {
    const item = account(String(value), [flow(old, 'deposit', value)], 0);
    item.broker = {...item.broker, cash: value, total: value};
    return item;
  });
  const market = {...EMPTY_MARKET, instruments: { A: {
    id: 1, name: 'Акция', sector: null, issuer: 'A', splits: [],
    prices: [[purchase, 100], [previous, 110]] as [string, number][],
  }}};
  const accounts = [main, ...other];
  const {days} = accountLedger(accounts, market, day);
  expect(days.at(-2)).toMatchObject({nav: 1140, source: 'estimate', date: previous});
  expect(days.at(-1)).toMatchObject({nav: 1146, source: 'broker', pnl: 6});
  const allPeriod = periodMetrics(days);
  expect(allPeriod.twr).toBeNull();
  expect(returnFragments(days, allPeriod.series).at(-1)).not.toBeNull();
  expect(periodMetrics(days.slice(-2)).twr).toBeCloseTo(1146 / 1130 - 1);
  const withMissingQuote = accountLedger(accounts, EMPTY_MARKET, day);
  expect(withMissingQuote.days.at(-2)).toMatchObject({nav: null, valued: 1030});
  expect(withMissingQuote.days.at(-1)).toMatchObject({nav: 1146, pnl: null});
});

it('не включает остаток закрытого счёта в оценку общей даты после закрытия', () => {
  const closed: Import = {...account('closed', [trade('buy', 100)], 1), asOf: '2026-12-10'};
  closed.account.closed = true;
  closed.account.closedOn = day;
  closed.broker.total = 0;
  const active = account('active', [{...trade('buy', 20), id: 'deposit', type: 'deposit', quantity: 0, ticker: ''}], 0);
  active.broker.total = 20;
  const combined = accountLedger([closed, active], EMPTY_MARKET, day);
  expect(combined.positions).toEqual([]);
  expect(combined.days[0]).toMatchObject({nav: 20, pnl: null});
  expect(brokerSum([closed, active], day, 'total')).toBe(20);
});

it('сохраняет снимки и оставляет пропуски на общих датах без оценки целого счёта', () => {
  const earlier = {...account('sparse', [], 0), asOf: '2026-12-07', broker: {cash: 20, total: 20, foreign: false, positions: {}}};
  const latest = {...earlier, asOf: day, broker: {...earlier.broker, total: 30, cash: 30}};
  const sparse = mergeBrokerSnapshots(earlier, latest);
  const date = '2026-12-07';
  const active = account('active', [{...trade('buy', 20), id: 'deposit', type: 'deposit', quantity: 0,
    ticker: '', date, time: date}], 0);
  active.broker.total = 20;
  const selected = [sparse, active];
  expect(combinedHistory(selected).firstDay).toBe(date);
  expect(accountLedger(selected, EMPTY_MARKET, day).days.map(row => row.nav)).toEqual([40, null, 50]);
  expect(accountLedger([sparse], EMPTY_MARKET, date).days[0].nav).toBe(20);
});

it('восстанавливает стоимость и TWR счёта с валютой по рублёвым котировкам и курсам ЦБ', () => {
  const opening = '2026-12-07';
  const prev = '2026-12-08';
  const item = account('main', [
    {...trade('buy', 0), type: 'unmapped', id: 'fx', ticker: '', date: '2026-12-06'},
    {...trade('buy', 120), type: 'deposit', id: 'dep', ticker: '', date: opening},
    {...trade('buy', 100), date: opening},
  ], 1);
  item.broker = {...item.broker, total: 316, cash: null, cashValue: 200, foreign: true,
    currencies: [{code: 'BBG0013HGFT4', quantity: 2, rubValue: 180}]};
  const market = {...EMPTY_MARKET, fx: {USD: [[opening, 88], [prev, 90]] as [string, number][]}, instruments: { A: {
    id: 1, name: 'Акция', sector: null, issuer: 'A', splits: [],
    prices: [[opening, 100], [prev, 110]] as [string, number][],
  }}};
  const {days} = accountLedger([item], market, day);
  expect(days.at(-3)?.nav).toBe(296);
  expect(days.at(-2)?.nav).toBe(310);
  expect(days.at(-1)).toMatchObject({nav: 316, pnl: 6});
  expect(periodMetrics(days.slice(-2)).twr).toBeCloseTo(316 / 296 - 1);
});

it('считает TWR сопоставимой части и прерывает линию на операции по бумаге без цены', () => {
  const opening = '2026-12-06';
  const previous = '2026-12-07';
  const sale = '2026-12-08';
  const item = account('main', [
    {...trade('buy', 400), type: 'deposit', id: 'dep', ticker: '', date: opening},
    {...trade('buy', 100), date: opening},
    {...trade('buy', 200), id: 'buy-b', ticker: 'B', quantity: 2, date: opening},
    {...trade('sell', 120), ticker: 'B', date: sale},
  ], 1);
  const market = {...EMPTY_MARKET, instruments: { A: {
    id: 1, name: 'Акция', sector: null, issuer: 'A', splits: [],
    prices: [[opening, 100], [previous, 110], [sale, 115], [day, 120]] as [string, number][],
  }}};
  const {days} = accountLedger([item], market, day);
  expect(partialValuations(days)).toEqual([200, 210, 335, 340]);
  const returns = partialReturns(days);
  expect(returns[0]).toBe(0);
  expect(returns[1]).toBeCloseTo(.05);
  expect(returns[2]).toBeNull();
  expect(returns[3]).toBeCloseTo(340 / 335 - 1);
});

it('связывает оценки через дни без котировок только при отсутствии внешних потоков', () => {
  const first = '2026-11-29';
  const item = account('main', [
    {...trade('buy', 100), type: 'deposit', id: 'dep', ticker: '', date: first},
    {...trade('buy', 100), date: first},
  ], 1);
  const market = {...EMPTY_MARKET, instruments: { A: {
    id: 1, name: 'Акция', sector: null, issuer: 'A', splits: [],
    prices: [[first, 100], [day, 110]] as [string, number][],
  }}};
  item.broker.total = 110;
  item.broker.cash = 0;
  const series = accountLedger([item], market, day).days;
  expect(series.at(-2)?.nav).toBeNull();
  expect(periodMetrics(series).twr).toBeCloseTo(.1);
  const gap = series.at(-2)!;
  gap.flows.deposit = 10;
  gap.flows.withdraw = 10;
  expect(periodMetrics(series).twr).toBeNull();
});

it('показывает более свежий проверяемый итог, если полный портфель оценён только на старых датах', () => {
  const start = '2026-12-01';
  const deposit = {...trade('buy', 100), id: 'dep', type: 'deposit' as const, ticker: '', date: start};
  const healthy = account('С историей', [deposit, {...deposit, id: 'interest', type: 'interest', amount: 10, date: day}], 0);
  const incomplete = account('С пробелом', [deposit,
    {...deposit, id: 'gap', type: 'unmapped', date: '2026-12-06'}], 0);
  const accounts = [healthy, incomplete];
  const {days} = accountLedger(accounts, EMPTY_MARKET, day);
  expect(days.find(row => row.date === '2026-12-05')?.nav).toBe(200);
  const recent = comparablePerformance(accounts, EMPTY_MARKET, start, day, days);
  expect(recent).toMatchObject({to: day, accounts: ['С историей'], profit: 10});
  expect(recent?.twr).toBeCloseTo(.1);
});

it('использует оценку из снимка для короткой синей линии отдельно от расчёта прибыли', () => {
  const date = '2026-11-29';
  const item = account('main', [
    {...trade('buy', 120), type: 'deposit', id: 'dep', ticker: '', date},
    {...trade('buy', 100), date},
  ], 1);
  item.broker = {...item.broker, total: 160, prices: {A: 140}};
  const {days} = accountLedger([item], EMPTY_MARKET, day);
  expect(days.find(row => row.date === '2026-12-01')?.indicativeNav).toBeUndefined();
  expect(days.at(-2)).toMatchObject({nav: null, indicativeNav: 160});
  expect(periodMetrics(days.slice(-3))).toMatchObject({profit: null, twr: null});
});
