import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { canUseBrokerEnv, importTransactions } from './api';
import { moscowDay, type Import } from './ledger';
import { normalizeImport, saveRefreshedAccounts } from './storage';

const INTERVAL = 15 * 60_000;

export function useMoscowDay() {
  const [day, setDay] = useState(moscowDay);
  useEffect(() => {
    const update = () => setDay(moscowDay());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return day;
}

// Старые импорты не содержат отметки об источнике. Сервер проверяет, доступен
// ли конкретный сохранённый счёт по локальному токену, до чтения операций.
const eligible = (item: Import) => !item.account.closed && item.localSync !== false;
const snapshotKey = (item: Import) => item.account.id + '/' + item.asOf;

export function usePortfolioSync(accounts: Import[], paused: boolean, setLocal: Dispatch<SetStateAction<Import[]>>) {
  const client = useQueryClient();
  const canSync = process.env.NODE_ENV !== "production" && !paused && accounts.some(eligible) && canUseBrokerEnv();
  const refresh = useRef<() => void>(() => {});
  const [progress, setProgress] = useState('');
  const [errors, setErrors] = useState(new Map<string, string>());
  const retryAfter = useRef(new Map<string, number>());

  useEffect(() => {
    setProgress('');
    if (!canSync) return;
    const controller = new AbortController();
    const { signal } = controller;
    let busy = false;

    async function run(force: boolean) {
      if (busy || signal.aborted || (!force && document.hidden)) return;
      const now = Date.now();
      const today = moscowDay();
      const due = accounts.filter(item => eligible(item) && (force ||
        ((retryAfter.current.get(snapshotKey(item)) ?? 0) <= now &&
          (item.asOf.slice(0, 10) < today || now - Date.parse(item.asOf) >= INTERVAL))));
      if (!due.length) return;
      busy = true;
      const updates: Import[] = [];
      const failures = new Map<string, string>();
      try {
        // Импорт включает историю сделок и котировки. Запрашиваем счета по очереди.
        for (const [index, item] of Array.from(due.entries())) {
          if (signal.aborted) return;
          const id = item.account.id;
          setProgress(`Обновляем у брокера · ${index + 1} из ${due.length}`);
          try {
            const fresh = await importTransactions(null, id, signal);
            if (signal.aborted) return;
            if (fresh.account.id !== id || fresh.broker.total == null || Date.parse(fresh.asOf) <= Date.parse(item.asOf) ||
                !Number.isFinite(Date.parse(fresh.asOf)) || (item.operations.length && !fresh.operations.length)) {
              throw new Error('Брокер не вернул полный новый снимок.');
            }
            updates.push(normalizeImport(fresh));
          } catch (error) {
            if (signal.aborted) return;
            failures.set(snapshotKey(item), error instanceof Error ? error.message : 'Брокер недоступен.');
          }
        }
        if (updates.length) {
          const saved = await saveRefreshedAccounts(updates);
          if (signal.aborted) return;
          for (const item of due) {
            if (!saved.has(item.account.id) && !failures.has(snapshotKey(item))) {
              failures.set(snapshotKey(item), 'Локальная копия удалена в другой вкладке.');
            }
          }
          if (saved.size) setLocal(items => items.map(item => saved.get(item.account.id) ?? item));
          void client.invalidateQueries({queryKey: ['portfolio-market']});
        }
      } catch {
        for (const item of due) failures.set(snapshotKey(item), 'Не удалось сохранить снимок в браузере.');
      } finally {
        busy = false;
        if (!signal.aborted) {
          for (const item of due) {
            const id = snapshotKey(item);
            if (failures.has(id)) retryAfter.current.set(id, Date.now() + INTERVAL);
            else retryAfter.current.delete(id);
          }
          setErrors(previous => {
            const next = new Map(previous);
            for (const item of due) next.delete(snapshotKey(item));
            failures.forEach((value, id) => next.set(id, value));
            return next;
          });
          setProgress('');
        }
      }
    }

    const check = () => { void run(false); };
    refresh.current = () => { void run(true); };
    check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [accounts, canSync, client, setLocal]);

  const failed = accounts.filter(item => eligible(item) && errors.has(snapshotKey(item)));
  return {canSync, progress, refresh: () => refresh.current(),
    error: canSync && failed.length ? failed.map(item => item.account.name + ' · ' + errors.get(snapshotKey(item))).join(' ') : ''};
}
