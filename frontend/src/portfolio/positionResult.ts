import Decimal from 'decimal.js';
import type { Import, Instrument, Market } from './ledger';
import { amountInRubles } from './currency';
import { money } from './period';

export interface Lot {
  id: string; ticker: string; accountId: string; account: string; date: string; original: number;
  originalPrice:number; bought: number; left: number; price: number; fee: number; source: string; currency: string;
}
export interface Slice { id: string; date: string; quantity: number; cost: number; fee: number }
export interface FifoSale {
  id: string;
  accountId: string;
  account: string;
  date: string;
  quantity: number;
  proceeds: number;
  cost: number;
  fees: number;
  sellFee: number;
  slices: Slice[];
  valid: boolean;
}

export function consumeLots(lots: Lot[], quantity: number, mutate = false) {
  let remaining = quantity;
  const slices: Slice[] = [];
  for (const lot of lots) {
    if (remaining <= 1e-8) break;
    const qty = Math.min(remaining,lot.left);
    if (qty <= 0) continue;
    const cost = new Decimal(lot.price).times(qty).toNumber();
    const fee = new Decimal(lot.fee).times(qty).div(lot.bought).toNumber();
    slices.push({ id:lot.id,date:lot.date,quantity:qty,cost,fee });
    remaining -= qty;
    if (mutate) lot.left -= qty;
  }
  return { slices, complete:remaining <= 1e-8, cost:slices.reduce((s,l)=>s+l.cost,0), fee:slices.reduce((s,l)=>s+l.fee,0) };
}

export function positionResult(accounts: Import[], ticker: string, instrument: Instrument | undefined, day: string, fx?: Market['fx']) {
  const lots: Lot[] = [];
  const sales: FifoSale[] = [];
  let proceeds = 0, soldCost = 0, dividends = 0, coupons = 0, fees = 0, taxes = 0;
  let complete = true;
  for (const account of accounts) {
    const queue: Lot[] = [];
    let accountComplete = true;
    const tradeFees = new Map<string,number>();
    for (const op of account.operations) {
      if (op.date > day) break;
      if (op.type !== 'fee') continue;
      const trade = op.tradeId ?? (op.id.endsWith('-fee') ? op.id.slice(0,-4) : '');
      const value = amountInRubles(op, fx);
      if (trade && value !== null) tradeFees.set(trade,(tradeFees.get(trade) ?? 0)+value);
    }
    const splits = (instrument?.splits ?? []).filter(s => s.date <= day).slice().sort((a,b) => a.date.localeCompare(b.date));
    let index = 0;
    const applySplits = (date: string) => {
      while (index < splits.length && splits[index].date <= date) {
        const { ratio } = splits[index++];
        for (const lot of queue) { lot.bought *= ratio; lot.left *= ratio; lot.price /= ratio; }
      }
    };
    for (const op of account.operations) {
      if (op.date > day) break;
      if (op.ticker !== ticker) continue;
      applySplits(op.date);
      const amount = amountInRubles(op, fx);
      if (amount === null) { accountComplete = false; continue; }
      switch (op.type) {
        case 'buy':
          if (op.quantity <= 0) { accountComplete = false; break; }
          queue.push({ id:account.account.id+'/'+op.id, ticker, accountId:account.account.id, account:account.account.name,
            date:op.date, original:op.quantity, originalPrice:amount/op.quantity, bought:op.quantity, left:op.quantity, price:new Decimal(amount).div(op.quantity).toNumber(),
            fee:tradeFees.get(op.id) ?? 0, currency:'RUB', source:account.account.id === 'demo' ? 'Демо' : 'Т‑Инвестиции' });
          break;
        case 'sell':
        case 'redeem': {
          const quantity = op.type === 'redeem' ? queue.reduce((s,l)=>s+l.left,0) : op.quantity;
          const sale = consumeLots(queue,quantity,true);
          accountComplete = accountComplete && sale.complete && quantity > 0;
          soldCost += sale.cost;
          proceeds += amount;
          const sellFee = tradeFees.get(op.id) ?? 0;
          sales.push({ id: op.id, accountId: account.account.id, account: account.account.name, date: op.date,
            quantity, proceeds: amount, cost: sale.cost, fees: sale.fee + sellFee, sellFee,
            slices: sale.slices, valid: accountComplete });
          break;
        }
        case 'coupon': coupons += amount; break;
        case 'dividend': dividends += amount; break;
        case 'fee': fees += amount; break;
        case 'tax': taxes += amount; break;
        case 'amortization': {
          const left = queue.reduce((sum,lot)=>sum+lot.left,0);
          if (!left) { accountComplete = false; break; }
          const repayment = amount/left;
          for (const lot of queue.filter(l=>l.left>0)) {
            if (lot.price < repayment) accountComplete = false;
            lot.price -= repayment;
          }
          break;
        }
        case 'transfer_in':
        case 'transfer_out':
        case 'unmapped': accountComplete = false; break;
      }
    }
    applySplits(day);
    if (account.account.id !== 'demo' && day === account.asOf.slice(0,10) &&
      Math.abs(queue.reduce((s,l)=>s+l.left,0)-(account.broker.positions[ticker] ?? 0)) > 1e-6) accountComplete = false;
    complete = complete && accountComplete;
    lots.push(...queue);
  }
  lots.sort((a,b)=>a.date.localeCompare(b.date));
  const quantity = lots.reduce((s,l)=>s+l.left,0);
  const bought = lots.reduce((s,l)=>s+l.bought,0);
  const cost = lots.reduce((s,l)=>s.plus(new Decimal(l.left).times(l.price)),new Decimal(0)).toNumber();
  return { complete,lots,sales,quantity,bought,cost,proceeds:money(proceeds),soldCost,payouts:money(dividends+coupons),dividends,coupons,fees,taxes };
}
