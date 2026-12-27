import { investmentRows } from './investmentRows';
import { accountLedger } from './accounts';
import { addDays, buildLedger, type Market, type Import, type Operation } from './ledger';
import { xirr, periodMetrics, periodStart } from './period';
import { positionResult } from './positionResult';
import { simulateSale } from './saleModel';
import { normalizeImport } from './storage';
import { capitalComparison } from './analysisSeries';

const market:Market={benchmarks:{},instruments:{A:{id:null,name:'A',issuer:'A',sector:null,splits:[],
  prices:[['2025-12-30',1000],['2025-12-31',1500],['2026-01-02',1700]]}}};
const op=(id:string,date:string,type:Operation['type'],amount:number,quantity=0,ticker='A'):Operation=>
  ({id,date,time:date,type,amount,quantity,ticker,code:'',note:''});
const start='2026-01-01',end='2026-01-02';
const imports=(operations:Operation[]):Import=>({account:{id:'demo',name:'Тест',closed:false},asOf:end,
  broker:{cash:null,positions:{},foreign:false},instruments:{},notices:[],operations});
const ops=[op('in','2025-12-30','deposit',10000,0,''),op('buy','2025-12-30','buy',10000,10),
  op('sell',end,'sell',7200,4),op('d',end,'dividend',500),op('fee',end,'fee',50),op('tax',end,'tax',100)];

test('§8.5: 2750 за период, 7750 за всё время; равенство с NAV и компонентами',()=>{
  const ledger=buildLedger(ops,market,end);
  const result=(since?:string)=>investmentRows([imports(ops)],market,end,ledger.positions,since);
  expect(result().profit).toBe(7750);
  expect(result(start).rows[0]).toMatchObject({total:2750,realized:3200,openingGain:5000,dividends:500,coupons:0});
  expect(periodMetrics(ledger.days.filter(d=>d.date>=start)).profit).toBe(2750);
  expect(ledger.days.at(-1)?.nav).toBe(10200+7550);
});

test('FIFO, комиссия покупки, частичная продажа, закрытие и повторный вход',()=>{
  const events=[op('a',start,'buy',100,2),{...op('fa',start,'fee',4),tradeId:'a'},
    op('b',start,'buy',90,1),op('c',end,'sell',180,3),op('d',end,'buy',80,1),op('p',end,'coupon',9)];
  const r=positionResult([imports(events)],'A',undefined,end);
  expect(r.sales[0]).toMatchObject({cost:190,fees:4,slices:[{quantity:2,fee:4},{quantity:1,fee:0}]});
  expect(r).toMatchObject({quantity:1,cost:80,fees:4,coupons:9});
  const sim=simulateSale(r.lots,1,70,1,13,100,{price:72,fee:1});
  expect(sim).toMatchObject({gain:-11,taxChange:-1.43,basis:73,remaining:1,cash:-4});
  expect(r.lots.at(-1)?.left).toBe(1);
});

test('XIRR, TWR, встречные переводы внутри периметра и дубли',()=>{
  expect(xirr([['2025-01-01',-100],['2026-01-01',110]])).toBeCloseTo(.1,8);
  expect(xirr([[start,-100],[start,110]])).toBeNull();
  const first=imports([op('deposit',start,'deposit',100),op('out',end,'withdraw',70)]);
  const second={...imports([op('in',end,'deposit',70)]),account:{id:'two',name:'Другой',closed:false}};
  expect(periodMetrics(accountLedger([first,second],market,end).days)).toMatchObject({net:100,profit:0,twr:0});
  expect(normalizeImport(imports([ops[0],ops[0]])).operations).toHaveLength(1);
  expect(periodStart('custom',end,'2020-01-01',start)).toBe(start);
});

test('НКД учитывается в оценке один раз; отсутствующая история не подменяется нулём',()=>{
  const m:Market={...market,instruments:{A:{...market.instruments.A,kind:'bond',accruals:{[end]:4}}}};
  const events=[op('cash',start,'deposit',2000),op('buy',start,'buy',1502,1)];
  const ledger=buildLedger(events,m,end);
  expect(ledger.days[0].nav).toBeNull();
  expect(ledger.positions[0].value).toBe(1704);
  expect(ledger.days.at(-1)?.nav).toBe(2202);
});

test('стоимость конечного снимка и доходность используют согласованную цену брокера',()=>{
  const account=imports(ops);
  account.account.id='test';
  account.broker={cash:7550,total:18350,positions:{A:6},prices:{A:1800},foreign:false};
  const ledger=accountLedger([account],market,end);
  const profit=periodMetrics(ledger.days.filter(d=>d.date>=start)).profit;
  expect(profit).toBe(3350);
  expect(investmentRows([account],market,end,ledger.positions,start).profit).toBe(profit);
});

test('в сводку входят стоимости каждого счёта при разных ценах снимков одной бумаги',()=>{
  const accounts=[100,110].map((price,i)=>({...imports([op('cash',start,'deposit',100),op('buy',start,'buy',100,1)]),
    account:{id:'a'+i,name:'Счёт',closed:false},broker:{cash:0,total:price,positions:{A:1},prices:{A:price},foreign:false}}));
  const ledger=accountLedger(accounts,market,end);
  expect(ledger.positions[0].value).toBe(210);
  expect(ledger.days.at(-1)?.nav).toBe(210);
});

test('подтверждённый перевод через ночь учитывает деньги в пути и не меняет доход',()=>{
  const outgoing={...op('out',start,'withdraw',70,0,''),transferRef:'pair'};
  const incoming={...op('in',end,'deposit',70,0,''),transferRef:'pair'};
  const a=imports([op('cash','2025-12-31','deposit',100,0,''),outgoing]);
  const b={...imports([incoming]),account:{id:'b',name:'Второй',closed:false}};
  const ledger=accountLedger([a,b],market,end);
  expect(ledger.days.map(d=>d.nav)).toEqual([100,100,100]);
  expect(ledger.days[1].flows.withdraw).toBe(0);
  expect(ledger.days[2].flows.deposit).toBe(0);
  expect(ledger.days[2].operations[0].internal).toBe(true);
  expect(accountLedger([a],market,end).days[1].flows.withdraw).toBe(70);
});

test('дивиденды на карту дают доход и вывод, сохраняя остаток брокерского счёта', () => {
  const events = [
    op('cash', start, 'deposit', 1000, 0, ''),
    {...op('payment', end, 'dividend', 120), code: 'DIV_EXT'},
  ];
  const days = buildLedger(events, market, end).days;
  expect(days.at(-1)).toMatchObject({cash: 1000, nav: 1000, pnl: 120, flows: {dividend: 120, withdraw: 120}});
  expect(periodMetrics(days)).toMatchObject({profit: 120, net: 880});
});

test('продажа на другом счёте сохраняет проверяемые лоты при пробеле FIFO первого счёта', () => {
  const incomplete = imports([op('sale', end, 'sell', 120, 1)]);
  const complete = {...imports([op('buy', start, 'buy', 100, 1), op('sale', end, 'sell', 120, 1)]),
    account: {id: 'second', name: 'Второй', closed: false}};
  const result = positionResult([incomplete, complete], 'A', market.instruments.A, end);
  expect(result.complete).toBe(false);
  expect(result.sales.map(sale => [sale.accountId, sale.valid])).toEqual([['demo', false], ['second', true]]);
  expect(result.sales[1].slices[0].cost).toBe(100);
});

test('XIRR не выбирает произвольно одну из нескольких ставок', () => {
  expect(xirr([['2023-01-01', -100], ['2024-01-01', 230], ['2024-12-31', -132]])).toBeNull();
});

test('учитывает крупный взнос только за дни, когда капитал был в портфеле и индексе', () => {
  const first = '2026-01-01';
  const last = '2026-01-10';
  const invested = '2026-01-06';
  const m: Market = {instruments: {A: {...market.instruments.A,
    prices: [['2025-12-31', 100], [first, 120], [invested, 120], [last, 120]]}},
  benchmarks: {MCFTR: [['2025-12-31', 100], [first, 120], [invested, 120], [last, 120]]}};
  const operations = [op('deposit', addDays(first, -1), 'deposit', 10_000, 0, ''),
    op('buy', addDays(first, -1), 'buy', 10_000, 100), op('late', invested, 'deposit', 90_000, 0, '')];
  const days = buildLedger(operations, m, last).days.filter(day => day.date >= first);
  const result = periodMetrics(days);
  const final = capitalComparison(days, m, first, 10_000).at(-1);
  expect(result.capital).toBe(55_000);
  expect(result.capitalReturn).toBeCloseTo(2_000 / 55_000);
  expect(result.twr).toBeCloseTo(.2);
  expect(final?.matchedIndexValue).toBeCloseTo(102_000);
  expect(final?.matchedIndexReturn).toBeCloseTo(2_000 / 55_000);
  expect(final?.portfolioReturn).toBeCloseTo(2_000 / 55_000);
});

test('показывает прибыль и доходность Сбера за период при пробеле в старых партиях FIFO', () => {
  const m: Market = {instruments: {SBER: {...market.instruments.A,
    prices: [['2025-12-31', 250], [end, 275]]}}, benchmarks: {}};
  const account: Import = {...imports([op('div', end, 'dividend', 50, 0, 'SBER')]),
    account: {id: 'bank', name: 'Брокерский', closed: false},
    broker: {positions: {SBER: 10}, prices: {SBER: 275}, averageCosts: {SBER: 2200}, cash: 50, total: 2800, foreign: false}};
  const row = investmentRows([account], m, end, accountLedger([account], m, end).positions, start).rows[0];
  expect(row.r.complete).toBe(false);
  expect(row).toMatchObject({invested: 2200, usesAverageCost: true, total: 300, periodRate: .12, realized: 0, change: 250});
});

test('закрывает AAPL по реальным валютным суммам и восстанавливает стоимость счёта на каждом дне', () => {
  const first = '2026-01-01';
  const purchase = '2026-01-02';
  const last = '2026-01-03';
  const m: Market = {instruments: {AAPL: {...market.instruments.A, priceCurrency: 'USD', prices: [[purchase, 100]]}},
    benchmarks: {}, fx: {USD: [[first, 90], [last, 100]]}};
  const account: Import = {...imports([op('deposit', first, 'deposit', 10_000, 0, ''),
    {...op('fx', first, 'exchange', -9_000, 0, ''), counterCurrency: 'USD', counterAmount: 100},
    {...op('buy', purchase, 'buy', 100, 1, 'AAPL'), currency: 'USD'},
    {...op('sell', last, 'sell', 115, 1, 'AAPL'), currency: 'USD'}]),
  asOf: last, account: {id: 'usd', name: 'Валютный', closed: false},
  broker: {positions: {}, cash: 1_000, total: 12_500, foreign: true, currencies: [{code: 'USD', quantity: 115, rubValue: 11_500}]}};
  const ledger = accountLedger([account], m, last);
  expect(ledger.days.map(day => day.nav)).toEqual([10_000, 10_000, 12_500]);
  expect(investmentRows([account], m, last, ledger.positions, first).rows[0]).toMatchObject({
    ticker: 'AAPL', closed: last, total: 2500, realized: 2500, proceeds: 11500, soldCost: 9000,
  });
});

test('сверяет количество паёв Инвесткопилки по кодам TRUR и TCS60A1011U5', () => {
  const m: Market = {instruments: {TRUR: {...market.instruments.A, prices: [[start, 10], [end, 11]]}}, benchmarks: {}};
  const account = normalizeImport({...imports([op('deposit', start, 'deposit', 30, 0, ''), op('buy', start, 'buy', 30, 3, 'TRUR')]),
    account: {id: 'save', name: 'Инвесткопилка', closed: false},
    broker: {positions: {TCS60A1011U5: 3}, prices: {TCS60A1011U5: 11}, cash: 0, total: 33, foreign: false}});
  expect(account.broker.positions).toEqual({TRUR: 3});
  expect(accountLedger([account], m, end).days.map(day => day.nav)).toEqual([30, 33]);
});

test('после закрытия срок до даты просмотра не меняет доходность',()=>{
  const events=[op('a',start,'buy',10000,1),op('b',end,'sell',10120,1),op('f',end,'fee',3)];
  for(const date of [end,'2031-12-31']) {
    const row=investmentRows([imports(events)],market,date,[]).rows[0];
    expect(row).toMatchObject({capital:10000,total:117,periodRate:117/10000});
  }
});

test('продажа в день покупки, повторный вход, убыток и дивиденд после закрытия',()=>{
  const events=[op('a',start,'buy',100,1),op('b',start,'sell',110,1),
    op('c',start,'buy',200,1),op('d',start,'sell',170,1),op('e',end,'dividend',4)];
  expect(investmentRows([imports(events)],market,end,[]).rows[0]).toMatchObject({
    capital:300,total:-16,periodRate:-16/300});
  expect(investmentRows([imports(events)],market,end,[],end).rows[0]).toMatchObject({
    capital:0,total:4,periodRate:null});
});

test('за год в базе рыночный остаток и докупки, продажа учитывается только в прибыли',()=>{
  const events=[op('a','2025-12-30','buy',1000,1),op('b',start,'buy',1600,1),
    op('c',end,'sell',1800,1),op('d',end,'dividend',20),op('f',end,'fee',2),op('t',end,'tax',3)];
  const {positions}=buildLedger(events,market,end);
  expect(investmentRows([imports(events)],market,end,positions,start).rows[0]).toMatchObject({
    priorValue:1500,additions:1600,currentValue:1700,capital:3100,total:415,periodRate:415/3100});
});
