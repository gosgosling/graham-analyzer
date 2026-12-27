import { buildLedger, compareReturns, EMPTY_MARKET, type Market, type Operation } from './ledger';

const op = (date: string, type: Operation['type'], amount: number, ticker = '', quantity = 0): Operation => ({
  id: `${date}-${type}`, date, time: date, type, amount, ticker, quantity, note: '', code: '',
});

const market: Market = {
  instruments: {
    SBER: {
      id: 1, name: 'Сбер', sector: 'financial', issuer: 'SBER',
      splits: [{ date: '2026-10-14', ratio: 10 }],
      prices: [['2026-10-12', 100], ['2026-10-13', 110], ['2026-10-15', 12]],
    },
  },
  benchmarks: {
    MCFTR: [['2026-10-12', 1000], ['2026-10-13', 1020]],
    RUSFARIND: [['2026-10-14', 50], ['2026-10-15', 51]],
  },
};

const operations = [
  op('2026-10-12', 'deposit', 1100),
  op('2026-10-12', 'buy', 1000, 'SBER', 10),
  op('2026-10-13', 'deposit', 100),
  op('2026-10-13', 'withdraw', 50),
  op('2026-10-13', 'dividend', 25),
  op('2026-10-13', 'tax', 3),
  op('2026-10-13', 'fee', 2),
];

it('отделяет переоценку и выплаты от взносов, выводов, комиссий и налогов', () => {
  const snapshot = buildLedger(operations, market, '2026-10-13');
  expect(snapshot.positions[0]).toMatchObject({ quantity: 10, value: 1100, quoteDate: '2026-10-13' });
  expect(snapshot.days[1]).toMatchObject({ cash: 170, previousNav: 1100, nav: 1270, pnl: 120 });
  expect(snapshot.days[1].rate).toBeCloseTo(0.10);
  expect(compareReturns(snapshot.days, market)[1]).toMatchObject({ RUSFARIND: null });
  expect(compareReturns(snapshot.days, market)[1].MCFTR).toBeCloseTo(0.02);
});

it('учитывает дробление и переводит предыдущую котировку в новый масштаб', () => {
  const snapshot = buildLedger(operations, market, '2026-10-14');
  expect(snapshot.positions[0]).toMatchObject({ quantity: 100, price: 11, value: 1100 });
  expect(snapshot.days[2]).toMatchObject({ nav: 1270, pnl: 0, rate: 0 });
});

it('не подменяет отсутствующую цену нулём и не склеивает разорванную доходность', () => {
  const data = [
    op('2026-10-12', 'deposit', 1100),
    op('2026-10-13', 'buy', 1000, 'SBER', 10),
    op('2026-10-14', 'sell', 1080, 'SBER', 10),
  ];
  const snapshot = buildLedger(data, EMPTY_MARKET, '2026-10-14');
  expect(snapshot.days.map(day => day.nav)).toEqual([1100, null, 1180]);
  expect(compareReturns(snapshot.days, EMPTY_MARKET).map(row => row.portfolio)).toEqual([0, null, null]);
});

it('учитывает ввод бумаг как взнос по цене на ту дату и погашение как выплату', () => {
  const data = [
    op('2026-10-12', 'transfer_in', 0, 'SBER', 10),
    op('2026-10-13', 'redeem', 1100, 'SBER'),
  ];
  const snapshot = buildLedger(data, market, '2026-10-13');
  expect(snapshot.positions).toEqual([]);
  expect(snapshot.days[0]).toMatchObject({ cash: 0, nav: 1000, pnl: 0, rate: 0, securitiesIn: 1000 });
  expect(snapshot.days[1]).toMatchObject({ cash: 1100, nav: 1100, pnl: 100 });
});
