import { API_BASE_URL } from '../services/apiBase';
import type { Account, Import, Market, Point } from './ledger';

export interface Fundamentals {
  rate: number | null;
  source: string | null;
  shifts: number[];
  instruments: Record<string, { roe: number | null; basis: string | null; references: (number | null)[] }>;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  if (process.env.NODE_ENV === 'production' || !canUseBrokerEnv()) {
    throw new Error('Брокерский API доступен только на локальном сервере.');
  }
  const response = await fetch(`${API_BASE_URL}/portfolio${path}`, { credentials: 'omit', ...options });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(typeof data?.detail === 'string' ? data.detail : 'Не удалось получить данные. Повторите запрос.');
  }
  return response.json();
}

async function marketRequest<T>(path: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  const timeout = setTimeout(() => controller.abort(), 25_000);
  signal.addEventListener('abort', abort, {once: true});
  try {
    return await request<T>(path, {signal: controller.signal});
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

const localHosts = ['localhost', '127.0.0.1', '[::1]'];

export function canUseBrokerEnv(): boolean {
  if (process.env.NODE_ENV === "production") return false;
  const origin = window.location;
  const target = new URL(API_BASE_URL, origin.origin);
  return localHosts.includes(origin.hostname) && localHosts.includes(target.hostname);
}

function broker<T>(path: string, token: string | null, body: object, signal?: AbortSignal): Promise<T> {
  if (!canUseBrokerEnv()) return Promise.reject(new Error("Токен доступен только в локальной разработке."));
  const target = new URL(API_BASE_URL, window.location.origin);
  const secret = token === null ? null : token.trim();
  if (secret !== null && !/^[!-~]{12,512}$/.test(secret)) {
    return Promise.reject(new Error('Проверьте токен Т‑Инвестиций. В нём не должно быть пробелов.'));
  }
  const local = localHosts.includes(target.hostname);
  if (!window.isSecureContext || (target.protocol !== 'https:' && !local)) {
    return Promise.reject(new Error('Для токена откройте Graham Analyzer по HTTPS или на localhost.'));
  }
  return request<T>(path, {
    method: 'POST', cache: 'no-store', redirect: 'error', signal,
    headers: {
      'Authorization': secret === null ? 'LocalEnv' : `Bearer ${secret}`, 'X-Requested-With': 'graham-analyzer',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}

export const loadAccounts = (token: string | null, signal?: AbortSignal) =>
  broker<Account[]>('/t-invest/accounts', token, {}, signal);

export async function importTransactions(token: string | null, id: string, signal?: AbortSignal) {
  const result = await broker<Import>('/t-invest/import', token, { account_id: id }, signal);
  return {...result, localSync: token === null};
}

function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.max(1, Math.ceil(items.length / size)) },
    (_, i) => items.slice(i * size, (i + 1) * size));
}

export async function fetchPortfolioMarket(tickers: string[], since: string, till: string, signal: AbortSignal): Promise<Market> {
  const results = await Promise.allSettled(chunks(tickers, 40).map(batch => (
    marketRequest<Market>(`/market?${new URLSearchParams({ since, till, tickers: batch.join(',') })}`, signal)
  )));
  signal.throwIfAborted();
  const loaded = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  if (!loaded.length) throw new Error('Рыночные данные портфеля недоступны');
  return { instruments: Object.assign({}, ...loaded.map(part => part.instruments)), benchmarks: loaded[0].benchmarks };
}

export async function fetchBondMarket(bonds: [string, string][], till: string, signal: AbortSignal) {
  const instruments: Market['instruments'] = {};
  const failed: string[] = [];
  for (const batch of chunks(bonds, 5)) {
    const results = await Promise.allSettled(batch.map(([ticker, since]) =>
      marketRequest<Market['instruments'][string]>(`/bond-market?${new URLSearchParams({ticker, since, till})}`, signal)));
    signal.throwIfAborted();
    results.forEach((value, index) => {
      const [ticker] = batch[index];
      if (value.status === 'fulfilled') instruments[ticker] = value.value;
      else failed.push(ticker);
    });
  }
  return {instruments, failed};
}

export async function fetchFundMarket(ticker: string, since: string, till: string, signal: AbortSignal) {
  try {
    const path = ticker === 'SBER' ? '/sber-market' : '/fund-market';
    const instrument = await marketRequest<Market['instruments'][string]>(
      `${path}?${new URLSearchParams({ticker, since, till})}`, signal);
    return {instruments: {[ticker]: instrument}, failed: []};
  } catch (error) {
    if (signal.aborted) throw error;
    return {instruments: {}, failed: [ticker]};
  }
}

export async function fetchCurrencyMarket(currencies: string[], since: string, till: string, signal: AbortSignal) {
  const results = await Promise.allSettled(currencies.map(currency =>
    marketRequest<Point[]>(`/currency-market?${new URLSearchParams({currency, since, till})}`, signal)));
  signal.throwIfAborted();
  const fx: Record<string, Point[]> = {};
  const failed: string[] = [];
  results.forEach((value, index) => {
    const currency = currencies[index];
    if (value.status === 'fulfilled') fx[currency] = value.value;
    else failed.push(currency);
  });
  return {fx, failed};
}

export async function fetchFundamentals(tickers: string[], on: string, signal: AbortSignal): Promise<Fundamentals> {
  const results = await Promise.all(chunks(tickers, 16).map(batch => (
    request<Fundamentals>(`/fundamentals?${new URLSearchParams({ on, tickers: batch.join(',') })}`, { signal })
  )));
  return { ...results[0], instruments: Object.assign({}, ...results.map(part => part.instruments)) };
}
