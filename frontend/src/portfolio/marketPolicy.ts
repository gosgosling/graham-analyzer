import type { MarketOverview } from '../services/market.api';

type Overview = Pick<MarketOverview, 'valuation'|'as_of'|'today'|'ofz10'>;

export function marketPolicy(data: Overview | undefined, day: string, today: string) {
  if (day !== today) return {reason:'Для прошлых дат доступен ручной расчёт. Текущие показатели рынка к ним не применяются.'};
  if (!data) return {reason:'Нет свежей сводки рынка. Доступны ручные сценарии.'};
  const indexDate = data.today.IMOEX?.date;
  const rateDate = data.ofz10.last_date;
  const recent = (date: string | null | undefined) => date && date <= day &&
    Date.parse(day) - Date.parse(date) <= 7 * 86400000;
  if (!recent(indexDate) || !recent(rateDate) || !recent(data.as_of))
    return {reason:'Дата индекса, ОФЗ или сводки неизвестна, старше недели либо позже даты портфеля.'};
  const now = data.valuation.find(row => row.year === 'now');
  const years = data.valuation.filter(row => typeof row.year === 'number' && row.year < Number(day.slice(0,4))
    && row.year >= Number(day.slice(0,4))-10 && Number.isFinite(row.pe) && row.pe > 0 && row.companies > 0);
  if (!now || !(now.companies > 0) || !(now.pe > 0) || ![now.pe, now.premium, now.ofz10, now.earnings_yield].every(Number.isFinite)
    || now.premium == null || now.ofz10 == null || years.length < 5)
    return {reason:'Нужны текущие P/E, E/P, доходность ОФЗ и минимум пять годовых значений P/E за десять лет.'};
  const sorted = years.map(row => row.pe).sort((a,b) => a-b);
  const mid = Math.floor(sorted.length/2);
  const median = (sorted[mid]+sorted[Math.floor((sorted.length-1)/2)])/2;
  const price = now.pe <= median*.8 ? -1 : now.pe >= median*1.2 ? 1 : 0;
  const spread = now.premium;
  // Project heuristics. Require confirmation from both measures for the extremes.
  const target = spread < 0 ? (price === 1 ? 25 : price === 0 ? 40 : 50)
    : spread >= 5 ? (price === -1 ? 75 : price === 0 ? 60 : 50)
    : price === 1 ? 40 : 50;
  return {signal:{target, median, price, spread, years:years.length, pe:now.pe, earnings:now.earnings_yield,
    ofz:now.ofz10, companies:now.companies, indexDate:indexDate!, rateDate:rateDate!}};
}

export function needsReview(weight:number, target:number) {
  return weight < .25 || weight > .75 || Math.abs(weight*100-target) >= 5-1e-8;
}
