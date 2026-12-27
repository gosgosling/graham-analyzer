import { consumeLots, type Lot } from './positionResult';
import { money } from './period';

export const holdingRule = { version:'РФ · ст. 219.1 · 2026', years:3,
  source:'https://www.nalog.gov.ru/rn77/taxation/taxes/ndfl/nalog_vichet/inv_vichet/' };

export function holdingTerm(date: string, day: string) {
  const d = new Date(date);
  const originalMonth = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear()+holdingRule.years);
  if (d.getUTCMonth() !== originalMonth) d.setUTCDate(0);
  const held = (Date.parse(day)-Date.parse(date))/86400000;
  return { target:d.toISOString().slice(0,10), held, progress:Math.min(1,held*86400000/(d.getTime()-Date.parse(date))) };
}

export function simulateSale(lots: Lot[], qty: number, price: number, fee: number, rate: number | null,
  availableBase: number | null, rebuy: {price:number; fee:number} | null) {
  const left = lots.reduce((s,l)=>s+l.left,0);
  if (![qty,price,fee].every(Number.isFinite) || qty <= 0 || qty > left || price <= 0 || fee < 0 ||
    (rebuy && (!Number.isFinite(rebuy.price) || !Number.isFinite(rebuy.fee) || rebuy.price<=0 || rebuy.fee<0))) return null;
  const taken = consumeLots(lots,qty);
  const revenue = money(qty*price);
  const gain = money(revenue-taken.cost-taken.fee-fee);
  const taxChange = rate === null || rate < 0 || rate > 100 || availableBase === null || availableBase < 0 ? null :
    money((Math.max(0,availableBase+gain)-availableBase)*rate/100);
  const oldBasis = lots.reduce((s,l)=>s+l.left*(l.price+l.fee/l.bought),0);
  return { ...taken,revenue,gain,taxChange, remaining:left-qty+(rebuy ? qty : 0),
    cash:money(revenue-fee-(rebuy ? qty*rebuy.price+rebuy.fee : 0)),
    basis:money(oldBasis-taken.cost-taken.fee+(rebuy ? qty*rebuy.price+rebuy.fee : 0)) };
}
