import type { Import, Market, Operation } from './ledger';
import type { InvestmentRow } from './investmentRows';
import { amountInRubles, isRubles } from './currency';
import { money } from './period';

export const isSaleTax = (op: Operation) => op.type === 'tax' &&
  /^(?:TAX_SALE|TAX_SALE_REFUND|TAX_CORRECTION_SALE)$/.test(op.code);

export function taxReserve(accounts: Import[], rows: InvestmentRow[], market: Market, day: string,
  deduction = 0, confirmed?: number) {
  const since = day.slice(0, 4) + '-01-01';
  const events = accounts.flatMap(a => a.operations.filter(o => o.date >= since && o.date <= day));
  const trades = events.filter(o => o.type === 'sell' || o.type === 'redeem');
  const sold = rows.filter(row => row.r.sales.some(s => s.date >= since && s.date <= day));
  const sales = sold.flatMap(row => row.r.sales.filter(s => s.date >= since && s.date <= day));
  const uncertain = day < '2025-01-01' || accounts.some(a => /ИИС/i.test(a.account.name)) ||
    events.some(o => o.type === 'unmapped' || (o.type === 'fee' && !isRubles(o.currency))) ||
    trades.length !== sales.length || trades.some(o => !isRubles(o.currency)) ||
    sold.some(row => !row.r.complete || !['share','etf','bond'].includes(row.instrument?.kind ?? '')) ||
    sales.some(s => !s.valid);
  const result = uncertain ? null : money(sales.reduce((sum,s) => sum + s.proceeds - s.cost - s.fees, 0));
  const base = result === null ? null : Math.max(0, money(result - deduction));
  const accrued = base === null ? null : money(Math.min(base, 2400000)*0.13 + Math.max(0,base-2400000)*0.15);
  // General and year-end tax debits may belong to another base or tax year.
  const taxes = events.filter(o => o.type === 'tax');
  const identified = taxes.filter(isSaleTax);
  const withheld = confirmed ?? Math.max(0, money(identified.reduce((sum,o) => sum + (amountInRubles(o, market.fx) ?? 0), 0)));
  const ambiguous = taxes.some(o => !identified.includes(o) && !/DIVIDEND|COUPON|^BOND_TAX|TAX_PREVIOUS_YEAR/.test(o.code));
  return {since,result,base,accrued,withheld,ambiguous,reserve: accrued === null ? null : Math.max(0,money(accrued-withheld))};
}
