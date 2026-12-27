import { API_BASE_URL } from '../services/apiBase';
import type { Instrument, Market } from './ledger';

type Quotes = Record<string, Pick<Instrument, 'sector' | 'prices' | 'splits'>>;

// The URL is identical for every account, even for an empty report.
export async function publicPrices(signal: AbortSignal): Promise<Quotes> {
  const response = await fetch(API_BASE_URL + '/market/daily-prices', {signal, credentials:'omit', referrerPolicy:'no-referrer'});
  if (!response.ok) throw new Error('История рынка недоступна');
  return response.json();
}

export function enrichReport(instruments: Market['instruments'], quotes?: Quotes) {
  if (!quotes) return instruments;
  return Object.fromEntries(Object.entries(instruments).map(([ticker,item])=>{
    const listed = quotes[ticker];
    if (!listed) return [ticker,item];
    const prices = Array.from(new Map([...listed.prices, ...item.prices])).sort(([a],[b])=>a.localeCompare(b));
    return [ticker,{...item, prices, sector:listed.sector, splits:listed.splits}];
  })) as Market['instruments'];
}
