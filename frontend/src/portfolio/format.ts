import { isRubles } from './currency';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const short = new Intl.DateTimeFormat('ru-RU', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export const units = (value: number) => number.format(value).replace('-', '−');
export const rub = (value: number | null) => value === null ? '—' : `${units(value === 0 ? 0 : value)} ₽`;
export const signedRub = (value: number | null) => value === null ? '—' : `${value > 0 ? '+' : ''}${rub(value)}`;
export const cashAmount = (value: number | null, currency?: string, signed = false) => {
  if (value === null) return '—';
  const sign = signed && value > 0 ? '+' : '';
  return sign + (isRubles(currency) ? rub(value) : `${units(value)} ${currency}`);
};
export const percent = (value: number | null, sign = false) => value === null ? '—'
  : `${sign && value > 0 ? '+' : ''}${(100 * value).toLocaleString('ru-RU', { maximumFractionDigits: 1 }).replace('-', '−')}%`;
export function percentagePoints(value: number | null) {
  if (value === null) return '—';
  const points = Math.round(value * 10_000) / 100;
  return `${points > 0 ? '+' : ''}${units(points === 0 ? 0 : points)} п.п.`;
}
export function benchmarkPercent(value: number | null) {
  if (value === null) return '—';
  const percentage = Math.round(value * 10_000) / 100;
  return `${percentage > 0 ? '+' : ''}${units(percentage === 0 ? 0 : percentage)}%`;
}
export const shortDate = (day: string) => short.format(new Date(day));
export const dateLabel = (day: string) => day.split('-').reverse().join('.');
export const tone = (value: number | null) => value === null || value === 0 ? '' : value > 0 ? 'is-positive' : 'is-negative';
