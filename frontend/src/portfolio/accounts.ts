import { money, netFlow, periodMetrics } from './period';
import { hasUnknownFlow, replayBrokerHistory, snapshotDay } from './brokerHistory';
import { addDays, blankFlows, buildLedger, type Day, type Holding, type Import, type Ledger, type Market, type Operation } from './ledger';
import { currencyCode, isRubles } from './currency';

const closedBy = (item: Import, day: string) =>
  item.account.closed && day >= (item.account.closedOn ?? item.asOf.slice(0, 10));

export function combinedHistory(accounts: Import[]) {
  // All open accounts must cover the selected date. Closed accounts have no later activity.
  const open = accounts.filter(item => !item.account.closed);
  const cutoff = (open.length ? open : accounts).map(item => item.asOf.slice(0, 10)).sort();
  const lastDay = open.length ? cutoff[0] : cutoff[cutoff.length - 1];
  const operations = accounts.flatMap(item => item.operations.filter(op => op.date <= lastDay)
    .map(op => ({ ...op, id: item.account.id + '/' + op.id }))).sort((a, b) => a.time.localeCompare(b.time));
  const firstDay = [lastDay, operations[0]?.date, ...accounts.flatMap(item => (item.snapshots ?? []).map(snapshot => snapshot.date))]
    .filter((date): date is string => !!date).sort()[0];
  const instruments: Market['instruments'] = {};
  for (const account of accounts) {
    for (const [ticker, instrument] of Object.entries(account.instruments)) {
      const previous = instruments[ticker];
      instruments[ticker] = previous ? { ...instrument, accruals: {...previous.accruals,...instrument.accruals}, prices: Array.from(new Map([...previous.prices, ...instrument.prices]))
        .sort(([a], [b]) => a.localeCompare(b)) } : instrument;
    }
  }
  return { firstDay, lastDay, operations, instruments };
}

// One calculation can request the same account for the chart, coverage and
// reconciliation. Keep only the selected snapshot, never reuse it across imports.
export function accountHistory(market: Market, day: string) {
  const raw = new Map<Import, Ledger>();
  const histories = new Map<Import, Ledger>();
  function snapshot(item: Import) {
    let ledger = raw.get(item);
    if (!ledger) {
      ledger = buildLedger(item.operations, market, item.asOf.slice(0, 10));
      raw.set(item, ledger);
    }
    return ledger;
  }
  function read(item: Import, till: string) {
    if (till !== day) return historicalAccount(item, market, till);
    let ledger = histories.get(item);
    if (!ledger) {
      ledger = historicalAccount(item, market, till, snapshot);
      histories.set(item, ledger);
    }
    return ledger;
  }
  return {snapshot, read};
}

function historicalAccount(account: Import, market: Market, till: string,
  snapshot = (item: Import) => buildLedger(item.operations, market, item.asOf.slice(0, 10))): Ledger {
  const anchor = account.asOf.slice(0, 10);
  if (account.account.closed && account.broker.total === 0) {
    const closedOn = account.account.closedOn ?? anchor;
    const history = historicalAccount({...account, account: {...account.account, closed: false}, asOf: closedOn,
      broker: {cash: 0, total: 0, foreign: false, positions: {}}}, market, till < closedOn ? till : closedOn);
    if (till < closedOn) return history;
    const closing = snapshotDay(closedOn, 0, 0);
    const days = history.days;
    for (let date = addDays(closedOn, 1); date <= till; date = addDays(date, 1)) {
      days.push({...closing, date, source: undefined, previousNav: 0, pnl: 0, returnBreak: false});
    }
    return {days, positions: []};
  }
  const ledger = till === anchor ? snapshot(account) : buildLedger(account.operations, market, till);
  if (account.account.id === 'demo' || account.account.closed || account.broker.total == null) return ledger;
  // An opening date before the first transaction has no holdings to replay.
  if (till < anchor && (!account.operations.length || account.operations[0].date > till)) {
    const days = (account.snapshots ?? []).filter(row => row.date <= till)
      .sort((a, b) => a.date.localeCompare(b.date)).map(row => snapshotDay(row.date, row.total, row.cash));
    return {days, positions: []};
  }
  const full = anchor === till ? ledger : snapshot(account);
  const brokerNav = account.broker.total;
  const archived = new Map((account.snapshots ?? []).filter(snapshot => snapshot.date <= till)
    .map(snapshot => [snapshot.date, snapshot]));
  const last = full.days.at(-1);
  const firstOperation = full.days[0]?.date ?? anchor;
  const savedBeforeOperations = Array.from(archived.values()).filter(snapshot => snapshot.date < firstOperation)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(snapshot => snapshotDay(snapshot.date, snapshot.total, snapshot.cash));
  if (!last) {
    return {
      days: till < anchor ? savedBeforeOperations : [...savedBeforeOperations, snapshotDay(anchor, brokerNav, account.broker.cash)],
      positions: till === anchor ? snapshotPositions([account], market, anchor, []) : [],
    };
  }
  const positions = snapshotPositions([account], market, anchor, full.positions);
  const expected = new Map(full.positions.map(position => [position.ticker, position.quantity]));
  const matches = Array.from(new Set([...Object.keys(account.broker.positions), ...Array.from(expected.keys())]))
    .every(ticker => Math.abs((expected.get(ticker) ?? 0) - (account.broker.positions[ticker] ?? 0)) < 1e-6);
  const balances = new Map<string, number>();
  for (const {code, quantity} of account.broker.currencies ?? []) {
    const key = currencyCode(code) ?? code;
    balances.set(key, (balances.get(key) ?? 0) + quantity);
  }
  const fxMatch = (!account.broker.foreign || balances.size > 0) &&
    Array.from(new Set([...Object.keys(last.foreignCash ?? {}), ...Array.from(balances.keys())]))
      .every(code => Math.abs((last.foreignCash?.[code] ?? 0) - (balances.get(code) ?? 0)) < 1e-6);
  const reconstructed = matches && fxMatch && account.broker.cash !== null &&
    Math.abs(last.cash - account.broker.cash) <= 0.02 && !last.issues;
  const replayed = reconstructed && full.days.every(row => row.nav !== null)
    ? new Map() : replayBrokerHistory(account, market, full.days, till);
  let previous = savedBeforeOperations.at(-1);
  const days = full.days.filter(row => row.date <= till).map(row => {
    const estimate = replayed.get(row.date);
    const saved = archived.get(row.date);
    const brokerSnapshot = row.date === anchor || !!saved;
    const estimated: Day = estimate ? {...row, ...estimate, priced: estimate.valued ?? estimate.cash, issues: 0} : row;
    const current: Day = row.date === anchor ? {
      ...row, nav: brokerNav, issues: previous?.source === 'estimate' ? 0 : row.issues, cash: account.broker.cash ?? row.cash, source: 'broker',
      missing: positions.filter(position => position.value === null).length,
      stale: positions.filter(position => position.stale).length,
    } : saved ? {...estimated, nav: saved.total, cash: saved.cash ?? estimated.cash, source: 'broker'} : estimated;
    const previousNav = previous ? previous.date === addDays(row.date, -1) ? previous.nav : null : row.previousNav;
    const priorReplayed = previous && replayed.has(previous.date);
    const crossesReplay = !reconstructed && (estimate ? !priorReplayed : brokerSnapshot ? !priorReplayed :
      previous?.source === 'broker' || !!priorReplayed);
    const returnBreak = !!crossesReplay || hasUnknownFlow(row, market.fx) || (!previous && brokerSnapshot && !reconstructed);
    const pnl = !returnBreak && current.nav !== null && previousNav !== null ?
      money(current.nav - previousNav - netFlow(current)) : null;
    const base = (previousNav ?? 0) + current.flows.deposit + current.securitiesIn;
    previous = {...current, previousNav, pnl, returnBreak, rate: pnl !== null && base > 0 ? pnl / base : null};
    return previous;
  });
  return {days: [...savedBeforeOperations, ...days], positions: till === anchor ? positions : replayed.get(till)?.holdings ?? ledger.positions};
}

function linkedTransfers(accounts: Import[]) {
  const candidates = new Map<string,{account:string; op:Operation}[]>();
  for (const account of accounts) {
    for (const op of account.operations) {
      if (!op.transferRef || !isRubles(op.currency) || !['deposit','withdraw'].includes(op.type)) continue;
      const group=candidates.get(op.transferRef) ?? [];
      group.push({account:account.account.id,op});
      candidates.set(op.transferRef,group);
    }
  }
  const matched=new Set<string>();
  for (const pair of Array.from(candidates.values())) {
    if (pair.length!==2) continue;
    const [a,b]=pair;
    if (a.account===b.account || a.op.type===b.op.type || a.op.amount!==b.op.amount) continue;
    for (const p of pair) matched.add(p.account+'/'+p.op.id);
  }
  return matched;
}

function compatibleFlows(rows: Day[], fx?: Market['fx']) {
  for (const row of rows) {
    if (row.issues || row.returnBreak || hasUnknownFlow(row, fx)) return undefined;
    if (row.nav !== null || !row.valuedScope) continue;
    const excluded: string[] = JSON.parse(row.valuedScope);
    if (row.operations.some(operation => excluded.includes(operation.ticker))) return undefined;
  }
  return {
    inflow: rows.reduce((sum, row) => sum + row.flows.deposit + row.securitiesIn, 0),
    outflow: rows.reduce((sum, row) => sum + row.flows.withdraw + row.securitiesOut, 0),
  };
}

export function accountLedger(accounts: Import[], market: Market, till: string, history = accountHistory(market, till)): Ledger {
  if (accounts.length === 1) {
    const ledger = history.read(accounts[0], till);
    for (const row of ledger.days) {
      if (row.nav === null && row.valued !== undefined) row.valuedFlows = compatibleFlows([row], market.fx);
    }
    return ledger;
  }
  const byDay = new Map<string, (Day & {accountId: string})[]>();
  const positions = new Map<string, Holding>();
  const snapshotOnly: {dates: Set<string>; openedOn?: string}[] = [];
  for (const account of accounts) {
    const ledger = history.read(account, till);
    if (!account.account.closed && !account.operations.length &&
      (account.broker.total !== 0 || account.snapshots?.some(snapshot => snapshot.total !== 0))) {
      snapshotOnly.push({dates: new Set(ledger.days.map(row => row.date)), openedOn: account.account.openedOn});
    }
    for (const row of ledger.days) {
      const group = byDay.get(row.date) ?? [];
      group.push({ ...row, accountId: account.account.id,
        operations: row.operations.map(op => ({ ...op, accountName:account.account.name, id: account.account.id + '/' + op.id })) });
      byDay.set(row.date, group);
    }
    for (const p of ledger.positions) {
      const previous = positions.get(p.ticker);
      positions.set(p.ticker, previous ? { ...p, quantity: previous.quantity + p.quantity,
        value: previous.value === null || p.value === null ? null : previous.value + p.value } : p);
    }
  }
  const internal=linkedTransfers(accounts);
  let inTransit=0;
  let previousClosing:number|null=0;
  let previousDate: string | undefined;
  const days = Array.from(byDay).sort(([a], [b]) => a.localeCompare(b)).map(([date, group]) => {
    const flows = blankFlows();
    for (const key of Object.keys(flows) as (keyof typeof flows)[]) flows[key] = group.reduce((s, d) => s + d.flows[key], 0);
    const sum = (key: 'cash' | 'priced' | 'issues' | 'missing' | 'stale' | 'securitiesIn' | 'securitiesOut') =>
      group.reduce((s, d) => s + d[key], 0);
    const operations=group.flatMap(d=>d.operations).sort((a,b)=>a.time.localeCompare(b.time));
    for (const op of operations) {
      if (!internal.has(op.id)) continue;
      op.internal=true;
      if (op.type==='withdraw') {flows.withdraw-=op.amount; inTransit+=op.amount;}
      if (op.type==='deposit') {flows.deposit-=op.amount; inTransit-=op.amount;}
    }
    const covered = snapshotOnly.every(({dates, openedOn}) => dates.has(date) || (openedOn && date < openedOn));
    const nav=covered && group.every(row => row.nav !== null) ?
      money(inTransit + group.reduce((sum,row) => sum + (row.nav ?? 0), 0)) : null;
    const indicativeNav = nav === null && covered && group.every(row => row.nav !== null || row.indicativeNav !== undefined)
      ? money(inTransit + group.reduce((sum, row) => sum + (row.nav ?? row.indicativeNav ?? 0), 0)) : undefined;
    const pricedAccounts = group.filter(row => row.nav !== null || row.valued !== undefined);
    const valued = nav === null && pricedAccounts.length ?
      money(pricedAccounts.reduce((sum,row) => sum + (row.nav ?? row.valued ?? 0), 0)) : undefined;
    const valuedScope = valued === undefined ? undefined : JSON.stringify(pricedAccounts.map(row =>
      [row.accountId, row.nav !== null ? null : row.valuedScope]));
    const valuedFlows = valued === undefined ? undefined : compatibleFlows(pricedAccounts, market.fx);
    const previousNav=previousDate && previousDate !== addDays(date, -1) ? null : previousClosing;
    previousClosing=nav;
    previousDate=date;
    const inflow = flows.deposit + sum('securitiesIn');
    const net = inflow - flows.withdraw - sum('securitiesOut');
    const returnBreak = group.some(row => row.returnBreak);
    const source: Day['source'] = group.some(row => row.source === 'estimate') ? 'estimate' : group.some(row => row.source === 'broker') ? 'broker' : undefined;
    const pnl = nav === null || previousNav === null || returnBreak ? null : money(nav - previousNav - net);
    const base = (previousNav ?? 0) + inflow;
    return { date,flows,previousNav,pnl,nav,indicativeNav,valued,valuedScope,valuedFlows,source,returnBreak,rate:pnl!==null && base>0 ? pnl/base : null,
      securitiesIn:sum('securitiesIn'),securitiesOut:sum('securitiesOut'),missing:sum('missing'),stale:sum('stale'),
      cash:sum('cash'),priced:money(sum('priced')+inTransit),issues:sum('issues'),operations,inTransit };
  });
  return { days, positions: Array.from(positions.values()) };
}

const usableReturn = (day: Day) => !day.returnBreak && !day.issues &&
  (day.rate !== null || (day.nav === 0 && day.previousNav === 0 && day.pnl === 0));

function lastContinuousWindow(days: Day[]) {
  let end = days.length - 1;
  while (end >= 0 && (days[end].rate === null || !usableReturn(days[end]))) end--;
  if (end < 0) return [];
  let start = end;
  while (start > 0 && usableReturn(days[start - 1]) && addDays(days[start - 1].date, 1) === days[start].date) start--;
  return days.slice(start, end + 1);
}

export function comparablePerformance(accounts: Import[], market: Market, start: string, end: string, whole: Day[], history = accountHistory(market, end)) {
  let participating = accounts;
  let window = lastContinuousWindow(whole);
  const lastWhole = window.at(-1)?.date;
  if (lastWhole !== end && accounts.length > 1) {
    const histories = accounts.map(account => ({account, days: history.read(account, end).days}));
    const date = histories.map(({days}) => [...days].reverse().find(day => day.date >= start &&
      (!lastWhole || day.date > lastWhole) && day.rate !== null && usableReturn(day))?.date)
      .filter((value): value is string => value !== undefined).sort().at(-1);
    if (date) {
      const active = histories.filter(({days}) => {
        const last = days.find(day => day.date === date);
        return last && usableReturn(last);
      }).map(({account}) => account);
      const recent = lastContinuousWindow(accountLedger(active, market, date, history).days.filter(day => day.date >= start));
      if (recent.length && (!lastWhole || recent[recent.length - 1].date > lastWhole)) {
        participating = active;
        window = recent;
      }
    }
  }
  if (!window.length) return null;
  const {profit, twr, irr, series} = periodMetrics(window);
  if (profit === null && twr === null) return null;
  return {profit, twr, irr, series, days: window, from: window[0].date, to: window[window.length - 1].date,
    accounts: participating.map(item => item.account.name)};
}

export type ComparablePerformance = NonNullable<ReturnType<typeof comparablePerformance>>;

export function performanceForCoveredAccounts(accounts: Import[], market: Market, start: string, end: string, history = accountHistory(market, end)) {
  const slice = (days: Day[]) => days.filter(day => day.date >= start && day.date <= end);
  const covered = accounts.filter(account => {
    const days = slice(history.read(account, end).days);
    if (days[0]?.date !== start || days.at(-1)?.date !== end) return false;
    const metrics = periodMetrics(days);
    return metrics.profit !== null && (metrics.opening !== 0 || metrics.closing !== 0 ||
      days.some(day => day.flows.deposit > 0 || day.securitiesIn > 0));
  });
  if (!covered.length || covered.length === accounts.length) return null;
  const days = slice(accountLedger(covered, market, end, history).days);
  const metrics = periodMetrics(days);
  return metrics.profit !== null ? {days, metrics, count: covered.length} : null;
}

export function brokerSum(accounts: Import[], day: string, key: 'cash' | 'total') {
  let total = 0;
  for (const account of accounts) {
    const imported = account.asOf.slice(0, 10);
    if (closedBy(account, day)) continue;
    if (imported !== day || account.broker[key] == null) return null;
    total += account.broker[key]!;
  }
  return total;
}

export function snapshotPositions(accounts: Import[], market: Market, day: string, historical: Holding[]): Holding[] {
  if (accounts.some(a => a.account.id === 'demo' || (a.asOf.slice(0, 10) !== day && !closedBy(a, day)))) return historical;
  const byTicker = new Map(historical.map(p => [p.ticker,p]));
  const combined = new Map<string,Holding>();
  for (const account of accounts) {
    if (closedBy(account, day)) continue;
    for (const [ticker, quantity] of Object.entries(account.broker.positions)) {
      if (!quantity) continue;
      const prior = byTicker.get(ticker);
      const instrument = market.instruments[ticker];
      const quoted = instrument?.kind !== 'bond' || account.broker.pricesIncludeNkd
        ? account.broker.prices?.[ticker] : undefined;
      const price = quoted ?? (prior && !prior.stale ? prior.price : null);
      const value = price === null ? null : money(price*quantity);
      const previous = combined.get(ticker);
      const units = (previous?.quantity ?? 0)+quantity;
      const total = value === null || previous?.value === null ? null : money((previous?.value ?? 0)+value);
      combined.set(ticker,{ ticker,instrument,quantity:units,value:total,
        price:previous ? total !== null && units !== 0 ? total/units : null : price,
        quoteDate:quoted !== undefined ? day : prior?.quoteDate ?? null,
        stale:!!previous?.stale || (quoted === undefined && !!prior?.stale) });
    }
  }
  return Array.from(combined.values());
}


/** Current broker values are distinct from the prices known for individual securities. */
export function brokerValuation(accounts: Import[], day: string) {
  const total = brokerSum(accounts, day, 'total');
  let cashValue = 0;
  for (const item of accounts) {
    if (closedBy(item, day)) continue;
    const {broker, asOf} = item;
    if (asOf.slice(0, 10) !== day) return {total, securities: null, cashValue: null};
    let legacy = broker.cash;
    if (broker.foreign) {
      legacy = broker.cash !== null && broker.currencies?.length && broker.currencies.every(currency => currency.rubValue !== null)
        ? broker.cash + broker.currencies.reduce((sum, currency) => sum + (currency.rubValue ?? 0), 0) : null;
    }
    const value = broker.cashValue ?? legacy;
    if (value === null) return {total, securities: null, cashValue: null};
    cashValue += value;
  }
  return {total, cashValue: money(cashValue), securities: total === null ? null : money(total - cashValue)};
}
