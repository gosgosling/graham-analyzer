import type { Market, Operation } from './ledger';

const currencies: Record<string, string> = {
  USD: 'USD', USD000UTSTOM: 'USD', BBG0013HGFT4: 'USD', USD000000TOD: 'USD',
  EUR: 'EUR', EURRUB: 'EUR', EUR_RUB__TOM: 'EUR', EUR_RUB__TOD: 'EUR', BBG0013HJJ31: 'EUR',
  CNY: 'CNY', CNYRUB: 'CNY', CNYRUB_TOM: 'CNY', CNYRUB_TOD: 'CNY', BBG0013HRTL0: 'CNY',
};

export function currencyCode(value: string): string | undefined {
  return currencies[value.toUpperCase()];
}

export const isRubles = (currency?: string) => !currency || /^(RUB|RUR|SUR)$/i.test(currency);

export function rateInRubles(fx: Market['fx'], date: string, currency?: string) {
  if (isRubles(currency)) return 1;
  const quotes = fx?.[currencyCode(currency!) ?? ''] ?? [];
  let low = 0;
  let high = quotes.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (quotes[middle][0] <= date) low = middle + 1;
    else high = middle;
  }
  const last = quotes[low - 1];
  return last && last[1] > 0 && Date.parse(date) - Date.parse(last[0]) <= 10 * 86_400_000 ? last[1] : null;
}

export function amountInRubles(op: Operation, fx: Market['fx']) {
  if (!op.amount) return 0;
  const rate = rateInRubles(fx, op.date, op.currency);
  return rate === null ? null : op.amount * rate;
}
