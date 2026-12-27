import type { Import } from './ledger';

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('graham-portfolio', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('accounts', { keyPath: 'account.id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('accounts', mode);
      const request = action(tx.objectStore('accounts'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? request.error);
      tx.onerror = () => reject(tx.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

export const savedAccounts = () => transaction('readonly', store => store.getAll()) as Promise<Import[]>;
export const forgetAccount = (id: string) => transaction('readwrite', store => store.delete(id));

export const saveAccounts = (items: Import[]) => transaction('readwrite', store => {
  for (const item of items.slice(0, -1)) store.put(item);
  return store.put(items[items.length - 1]);
});

export function normalizeImport(item: Import): Import {
  const ticker = (code: string) => ['TCS60A1011U5', 'RU000A1011U5', 'TRUR@', 'RU000A1011U5_SPB'].includes(code) ? 'TRUR' : code;
  const records = new Map(item.operations.map(op => [op.id, {...op, ticker: ticker(op.ticker)}]));
  const broker = item.broker;
  const positions: typeof broker.positions = {};
  const prices: NonNullable<typeof broker.prices> = {};
  const fifoCosts: NonNullable<typeof broker.fifoCosts> = {};
  const averageCosts: NonNullable<typeof broker.averageCosts> = {};
  const priceQuantities = new Map<string, number>();
  const unpricedFifo = new Set<string>();
  const unpricedAverage = new Set<string>();
  for (const [code, quantity] of Object.entries(broker.positions)) {
    const key = ticker(code);
    positions[key] = (positions[key] ?? 0) + quantity;
    const price = broker.prices?.[code];
    if (price != null) {
      prices[key] = (prices[key] ?? 0) + price * quantity;
      priceQuantities.set(key, (priceQuantities.get(key) ?? 0) + quantity);
    }
    if (broker.fifoCosts?.[code] == null) unpricedFifo.add(key);
    else fifoCosts[key] = (fifoCosts[key] ?? 0) + broker.fifoCosts[code];
    if (broker.averageCosts?.[code] == null) unpricedAverage.add(key);
    else averageCosts[key] = (averageCosts[key] ?? 0) + broker.averageCosts[code];
  }
  for (const [key, quantity] of Array.from(priceQuantities)) {
    if (quantity && Math.abs(positions[key] - quantity) < 1e-8) prices[key] /= quantity;
    else delete prices[key];
  }
  for (const key of Array.from(unpricedFifo)) delete fifoCosts[key];
  for (const key of Array.from(unpricedAverage)) delete averageCosts[key];
  const instruments: Import['instruments'] = {};
  for (const [code, instrument] of Object.entries(item.instruments)) {
    const key = ticker(code);
    const previous = instruments[key];
    instruments[key] = previous ? {...previous, ...instrument,
      prices: Array.from(new Map([...previous.prices, ...instrument.prices])).sort(([day], [next]) => day.localeCompare(next)),
      splits: Array.from(new Map([...previous.splits, ...instrument.splits].map(split => [split.date, split])).values()),
    } : instrument;
  }
  return {...item, instruments, broker: {...broker, positions, prices, fifoCosts, averageCosts},
    calendar: item.calendar?.map(event => ({...event, ticker: ticker(event.ticker)})),
    operations: Array.from(records.values()).sort((a,b)=>a.time.localeCompare(b.time))};
}


export function mergeBrokerSnapshots(previous: Import | undefined, incoming: Import): Import {
  const snapshots = new Map((previous?.snapshots ?? []).map(snapshot => [snapshot.date, snapshot]));
  for (const item of [previous, incoming]) {
    if (item?.broker.total != null) {
      const date = item.asOf.slice(0, 10);
      snapshots.set(date, {date, total: item.broker.total, cash: item.broker.cash});
    }
  }
  return {...incoming, snapshots: Array.from(snapshots.values()).sort((a, b) => a.date.localeCompare(b.date))};
}

// Пока шёл запрос, счёт могли удалить или обновить в другой вкладке.
// Читаем и записываем в одной транзакции, чтобы не потерять новый снимок.
export async function saveRefreshedAccounts(updates: Import[]) {
  const saved = new Map<string, Import>();
  await transaction('readwrite', store => {
    const requests = updates.map(update => {
      const request = store.get(update.account.id);
      request.onsuccess = () => {
        const current: Import | undefined = request.result;
        if (!current) return;
        if (Date.parse(current.asOf) >= Date.parse(update.asOf) || current.localSync === false || current.account.closed) {
          saved.set(current.account.id, normalizeImport(current));
          return;
        }
        const next = mergeBrokerSnapshots(current, update);
        store.put(next);
        saved.set(next.account.id, next);
      };
      return request;
    });
    return requests[0];
  });
  return saved;
}
