import { isRubles, currencyCode } from './currency';
import { type Import, type Operation, moscowDay } from './ledger';
import { isGovernmentBond, moneyFund } from './instrumentLabels';
import { workbookRows } from './reportWorkbook';

const normalized = (s: string) => s.toLowerCase().replace(/ё/g,'е').replace(/[\s*]+/g,'');
function number(s: string) {
  const value = s.replace(/\s/g,'').replace(',','.');
  if (!/^[+-]?\d+(\.\d+)?$/.test(value) || Math.abs(Number(value)) > 1e15) throw new Error('Некорректная сумма или количество.');
  return Number(value);
}
function date(s: string) {
  const iso = /^\d{5}(\.\d+)?$/.test(s) ? new Date((Math.floor(Number(s))-25569)*86400000).toISOString().slice(0,10)
    : s.replace(/^(\d\d)\.(\d\d)\.(\d{4})$/, '$3-$2-$1');
  if (!/^20\d\d-\d\d-\d\d$/.test(iso) || !Number.isFinite(Date.parse(iso)) ||
      new Date(iso).toISOString().slice(0,10) !== iso) throw new Error('Проверьте даты в отчёте.');
  return iso;
}
function clock(value: string) {
  if (!value) return '00:00:00';
  if (/^0([.,]\d+)?$/.test(value)) return new Date(Math.round(number(value)*86400)*1000).toISOString().slice(11,19);
  const match = /^(\d{1,2}:\d\d)(:\d\d)?/.exec(value);
  if (!match) throw new Error('Проверьте время сделки.');
  return match[1].padStart(5,'0') + (match[2] ?? ':00');
}
function rubles(value: string) {
  if (!isRubles(value) && !/^руб\.?$/i.test(value)) throw new Error('Поддерживаются только рублёвые отчёты.');
}

export function parseReport(rows: string[][]): Import {
  const operations: Operation[] = [];
  const positions: Record<string,number> = {};
  const instruments: Import['instruments'] = {};
  const prices: Record<string,number> = {};
  const ids = new Set<string>();
  let header: string[] = [];
  let section = '';
  let end = '';
  let cash: number | null = null;
  const reported: Record<string,number> = {};
  let currency = '';
  let hasCashTable = false;
  let hasTrades = false;
  let unrecognized = 0;
  for (const row of rows) {
    const title = row.filter(Boolean).join(' ');
    const labels = row.map(normalized);
    const columns = header;
    const get = (...names: string[]) => {
      const i = columns.findIndex(h=>names.includes(h));
      return row[i] ?? '';
    };
    if (!title) { section=''; continue; }
    const period = /за период.*?(\d{2}\.\d{2}\.\d{4}).*?(\d{2}\.\d{2}\.\d{4})/i.exec(title);
    if (period) {
      const until = date(period[2]);
      if (end && end !== until) throw new Error('В книге несколько отчётов. Выберите один отчёт с открытия счёта.');
      end = until;
      continue;
    }
    if (/^\d+\.\d*\s+[А-Яа-я]/.test(title)) {
      section = '';
      continue;
    }
    if (labels.includes('видсделки') && labels.includes('кодактива')) {
      section='trade'; header=labels; hasTrades=true; continue;
    }
    if (labels.includes('операция') && labels.includes('суммасписания')) {
      section='cash'; header=labels; hasCashTable=true; continue;
    }
    if (labels.some(s => s.startsWith('входящийостаток'))) {
      section=labels.includes('кодактива') ? 'assets' : labels.includes('валюта') ? 'balance' : '';
      header=labels; continue;
    }
    if (/^[A-Z]{3}$/.test(title)) { currency=title; section=''; continue; }
    if (!section || /^итого|^всего/i.test(title)) continue;
    if (section==='balance') {
      if (!get('валюта')) continue;
      const opening = number(row[header.findIndex(h=>h?.startsWith('входящийостаток'))] || '0');
      const closing = number(row[header.findIndex(h=>h?.startsWith('плановыйисходящийостаток'))] || get('исходящийостаток') || '0');
      if (opening || closing) rubles(get('валюта'));
      if (opening) throw new Error('Есть начальный остаток денег. Выберите отчёт с открытия счёта.');
      if (isRubles(get('валюта'))) cash=closing;
      continue;
    }
    const ticker = get('кодактива').toUpperCase();
    if (section==='assets' || section==='trade') {
      if (!ticker && !get('видсделки')) continue;
      if (!/^[A-Z0-9][A-Z0-9._-]{0,23}$/.test(ticker) || currencyCode(ticker) || isGovernmentBond(ticker) ||
          /облигац|ОФЗ/i.test(get('наименованиеактива','сокращенноенаименованиеактива')) || number(get('нкд') || '0'))
        throw new Error('Поддерживаются рублёвые акции и фонды без НКД.');
      rubles(get('валютацены'));
      const name = get('наименованиеактива','сокращенноенаименованиеактива','сокращенноенаименование') || ticker;
      instruments[ticker] ??= {id:null, name, issuer:ticker, sector:null, kind:moneyFund(ticker) || /БПИФ|фонд|ETF/i.test(name) ? 'etf' : 'share', source:'report', currency:'RUB', splits:[], prices:[]};
      if (section==='assets') {
        if (number(get('входящийостаток') || '0')) throw new Error('Есть входящие бумаги. Нужен отчёт с даты открытия счёта.');
        const closing = get('плановыйисходящийостаток');
        if (closing) reported[ticker]=(reported[ticker] ?? 0)+number(closing);
        if (get('рыночнаяцена') && number(get('рыночнаяцена'))>0) prices[ticker]=number(get('рыночнаяцена'));
        continue;
      }
    }
    const raw = get('датазаключения','дата') || get('датаисполнения');
    if (!raw && !get('видсделки','операция')) continue;
    const day = date(raw);
    const time = day+'T'+clock(get('время','времясовершения'))+'+03:00';
    const id = 'op'+operations.length;
    const common = {id, date:day, time, note:'', ticker, quantity:0, code:''};
    if (section==='trade') {
      const key = get('номерсделки') && [get('номерсделки'),day,ticker].join('/');
      if (key && ids.has(key)) continue;
      if (key) ids.add(key);
      const side = normalized(get('видсделки'));
      if (!['покупка','продажа'].includes(side)) throw new Error('Есть неподдерживаемый вид сделки, например РЕПО.');
      rubles(get('валютарасчетов')); rubles(get('валютакомиссии'));
      const quantity = number(get('количество'));
      const amount = Math.abs(number(get('суммасделки','сумма(безнкд)')));
      if (quantity<=0 || !amount) throw new Error('Проверьте количество и сумму сделки.');
      const type = side==='покупка' ? 'buy' : 'sell';
      positions[ticker]=(positions[ticker] ?? 0)+(type==='buy' ? quantity : -quantity);
      operations.push({...common,type,quantity,amount});
      // Exchange and clearing fees are already included in the brokerage fee.
      const fee = Math.abs(number(get('комиссияброкера') || '0')) + Math.abs(number(get('гербовыйсбор') || '0'));
      if (fee) operations.push({...common,id:id+'-fee',tradeId:id,type:'fee',amount:fee,code:'BROKER_FEE'});
    } else {
      rubles(get('валюта') || currency);
      const label = normalized(get('операция'));
      if (/^(покупка\/продажа|комиссиязасделки|гербовыйсбор)$/.test(label)) continue;
      const net = number(get('суммазачисления') || '0') - number(get('суммасписания') || '0');
      if (!net) continue;
      const type = /налог|ндфл/.test(label) ? 'tax' : /дивиденд/.test(label) ? 'dividend' :
        /купон/.test(label) ? 'coupon' : /пополнение|вводсредств/.test(label) ? 'deposit' :
        /вывод/.test(label) ? 'withdraw' : /комисси/.test(label) ? 'fee' : /процент/.test(label) ? 'interest' : 'unmapped';
      if (type==='unmapped') unrecognized++;
      const code = type!=='tax' ? '' : /дивиденд/.test(label) ? 'DIVIDEND_TAX' : /купон/.test(label) ? 'COUPON_TAX' :
        /итогугода/.test(label) ? 'TAX_PREVIOUS_YEAR' : /продаж|реализаци/.test(label) ? 'TAX_SALE' : 'TAX';
      operations.push({...common,type,code,amount:['tax','fee','withdraw'].includes(type) ? -net : net});
    }
  }
  if (!operations.length || !hasCashTable || !hasTrades) throw new Error('Не найдены разделы сделок и движения денег. Выберите полный брокерский отчёт Т‑Инвестиций в XLSX.');
  operations.sort((a,b)=>a.time.localeCompare(b.time));
  const last = operations[operations.length-1].date;
  const today = moscowDay();
  end = end || last;
  if (end > today) end = today;
  Object.assign(positions,reported);
  if (last > end || Object.values(positions).some(q=>q < -1e-7)) throw new Error('Проверьте даты и полноту истории покупок.');
  for (const [ticker,price] of Object.entries(prices)) if (price>0) instruments[ticker].prices.push([end,price]);
  const notices = ['Исторические котировки и дробления можно загрузить отдельно для всего рынка.'];
  if (Object.entries(positions).some(([ticker,q]) => q>0 && !prices[ticker])) notices.push('В отчёте нет цен части открытых позиций. Пока нет котировок, их стоимость и общая прибыль могут быть недоступны.');
  if (unrecognized) notices.push('Не распознано денежных операций: '+unrecognized+'. Итоги требуют проверки.');
  return {source:'report',localSync:false,account:{id:'local-xlsx',name:'Отчёт Т‑Инвестиций',closed:false},
    operations,instruments,asOf:end,broker:{cash,positions,foreign:false,prices},notices};
}

export async function readReport(file: File) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 10*1024*1024) throw new Error('Выберите XLSX до 10 МБ.');
  let rows: string[][];
  try { rows = workbookRows(new Uint8Array(await file.arrayBuffer())); }
  catch { throw new Error('Не удалось прочитать XLSX. Проверьте размер, формат и защиту файла.'); }
  return parseReport(rows);
}
