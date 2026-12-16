import { discounts, historical } from './marketStats';

test('медиана без пропусков и строгий ранг при совпадении', () => {
  expect(historical([7, null, 2, 4, 6], 6)).toMatchObject({ median: 5, below: 50, n: 4 });
  expect(historical([2, 4], 3).median).toBeNull();
  expect(historical([-1, 0, 1], 3).deviation).toBeNull();
});

test('порог включителен, равенство с опорной и нулевая цена исключены', () => {
  const rows = [0, 70, 80, 90, 100].map(price => ({ price, ticker: String(price), reference: 100 }));
  expect([0, 10, 20, 30].map(t => discounts(rows, t).length)).toEqual([3, 3, 2, 1]);
});
