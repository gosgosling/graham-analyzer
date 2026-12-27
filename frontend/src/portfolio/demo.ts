import { addDays, type Import, type Market, type Operation } from './ledger';
import type { Fundamentals } from './api';

export function demoPortfolio(today: string): { account: Import; market: Market; model: Fundamentals } {
  const count = 124;
  const start = addDays(today, -count);
  const day = (index: number) => addDays(start, index);
  const make = (index: number, type: Operation['type'], amount: number, ticker = '', quantity = 0): Operation => ({
    id: `demo-${index}-${type}-${ticker}`, type, amount, ticker, quantity,
    date: day(index), time: day(index) + 'T12:00:00+03:00', note: '', code: '',
  });
  const series = (base: number, growth: number, swing: number, period: number): [string, number][] => {
    const points = Array.from({ length: count + 1 }, (_, i): [string, number] => {
      const cycle = swing * Math.sin(i / period) * Math.sin(i / 150 + 0.6);
      const daily = swing ? 0.005 * Math.sin(i * 1.37) + 0.0035 * Math.sin(i * 0.58) : 0;
      return [day(i), base * (1 + growth * i / count + cycle + daily)];
    });
    return points.filter(([date], i) => i === 0 || ![0, 6].includes(new Date(date).getUTCDay()));
  };
  const instruments: Market['instruments'] = {
    SBER: { id: null, issuer: 'SBER', name: 'Сбербанк', kind:'share',currency:'RUB',country:'Россия',sector: 'financial', splits: [], prices: series(298, 0.13, 0.055, 9.5) },
    LKOH: { id: null, issuer: 'LKOH', name: 'ЛУКОЙЛ', kind:'share',currency:'RUB',country:'Россия',sector: 'energy', splits: [], prices: series(5550, 0.15, 0.06, 14) },
    IRAO: { id: null, issuer: 'IRAO', name: 'Интер РАО', kind:'share',currency:'RUB',country:'Россия',sector: 'utilities', splits: [], prices: series(2.35, -0.07, 0.053, 11) },
    MOEX: { id: null, issuer: 'MOEX', name: 'Московская биржа', kind:'share',currency:'RUB',country:'Россия',sector: 'financial', splits: [], prices: series(172, 0.07, 0.045, 10.5) },
  };
  const ops = [
    make(0, 'deposit', 1_000_000),
    make(0, 'buy', 298_000, 'SBER', 1000),
    make(0, 'buy', 277_500, 'LKOH', 50),
    make(0, 'buy', 94_000, 'IRAO', 40000),
    make(0, 'buy', 120_400, 'MOEX', 700),
    make(0, 'fee', 792),
    make(21, 'deposit', 120_000),
    make(39, 'buy', 62_800, 'SBER', 200),
    make(39, 'fee', 62.8),
    make(66, 'dividend', 32_000, 'SBER'),
    make(66, 'tax', 4_160),
    make(82, 'withdraw', 50_000),
    make(97, 'dividend', 11_800, 'LKOH'),
    make(97, 'tax', 1_534),
    make(113, 'sell', 31_460, 'LKOH', 5),
    make(113, 'fee', 31.46),
    make(120, 'withdraw', 16_000),
    make(count, 'dividend', 9_460, 'MOEX'),
    make(count, 'tax', 1_230),
  ];
  return {
    account: {
      account: { id: 'demo', name: 'Демо-портфель', closed: false }, operations: ops, instruments: {},
      asOf: today, broker: { cash: null, foreign: false, positions: {} }, notices: [],
    },
    market: {
      instruments,
      benchmarks: { MCFTR: series(7750, 0.059, 0.045, 12.5), RUSFARIND: series(136, 0.052, 0, 1) },
    },
    model: {
      rate: 16.4, source: 'Условная ставка', shifts: [-3, 0, 3],
      instruments: {
        SBER: { roe: 22.7, basis: 'Демо', references: [420, 356, 309] },
        LKOH: { roe: 15.1, basis: 'Демо', references: [7460, 6150, 5290] },
        IRAO: { roe: 11.6, basis: 'Демо', references: [5.9, 5.2, 4.5] },
        MOEX: { roe: 24.9, basis: 'Демо', references: [250, 210, 178] },
      },
    },
  };
}
