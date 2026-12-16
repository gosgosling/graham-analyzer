import type { MacroCompany } from '../services/market.api';

export function historical(values: (number | null | undefined)[], now?: number | null) {
  const valid = values.filter((x): x is number => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  const n = valid.length;
  const median = n >= 3 ? (valid[Math.floor((n - 1) / 2)] + valid[Math.floor(n / 2)]) / 2 : null;
  return {
    median, n,
    deviation: now != null && median != null && median > 0 ? (now / median - 1) * 100 : null,
    below: now != null && median != null ? valid.filter(x => x < now).length / n * 100 : null,
  };
}

export function discounts(rows: Pick<MacroCompany, 'price' | 'reference' | 'ticker'>[], threshold: number) {
  return rows.filter(r => r.price > 0 && r.price < r.reference &&
    r.price * 100 <= r.reference * (100 - threshold));
}
