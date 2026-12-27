import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PortfolioPage from '../pages/PortfolioPage';
import type { Import } from './ledger';
import { savedAccounts } from './storage';

jest.mock('../services/market.api', () => ({
  fetchMarketOverview: async () => {
    const day = jest.requireActual('./ledger').moscowDay();
    return {as_of:day,today:{IMOEX:{date:day}},ofz10:{last_date:day},valuation:[
      ...Array.from({length:10},(_,i)=>({year:Number(day.slice(0,4))-i-1,pe:10,companies:50})),
      {year:'now',companies:50,pe:5,earnings_yield:20,ofz10:13,premium:7},
    ]};
  },
}));
jest.mock('react-router-dom', () => ({ Link: 'a' }), {virtual: true});
jest.mock('recharts', () => ({ ResponsiveContainer: () => null }));
jest.mock('./storage', () => ({...jest.requireActual('./storage'),savedAccounts: jest.fn()}));
jest.mock('./api', () => ({
  canUseBrokerEnv: () => false,
  fetchPortfolioMarket: async () => ({instruments: {}, benchmarks: {}}),
  fetchFundMarket: async (ticker: string) => ({
    instruments: {[ticker]: {id: null, name: 'Т-Капитал Денежный рынок', sector: null, issuer: 'Т-Капитал', kind: 'etf',
      splits: [], prices: [['2026-12-07', 150], ['2026-12-08', 160]], logoUrl: 'https://example.test/tmon.png'}},
    failed: [],
  }),
  fetchBondMarket: async (bonds: [string, string][]) => bonds.some(([ticker]) => ticker === 'SU26238RMFS4') ?
    new Promise(() => {}) : ({
    instruments: {SU26254RMFS1: {
      id: null, name: 'ОФЗ 26254', sector: null, issuer: 'Минфин', kind: 'bond', currency: 'RUB',
      splits: [], prices: [['2026-12-07', 990], ['2026-12-08', 997]],
      accruals: {'2026-12-07': 10, '2026-12-08': 13},
      exchangeAccruals: {'2026-12-07': 10, '2026-12-08': 13},
    }},
    failed: [],
  }),
}));

it('открывает все счета и показывает брокерский остаток даже при неполной истории', async () => {
  const item: Import = { account: {id:'1111', name:'Первый', closed:false},
    asOf:'2026-12-09', instruments:{}, notices:[], operations:[],
    broker:{cash:500, total:650, positions:{}, foreign:false} };
  (savedAccounts as jest.Mock).mockResolvedValue([item, {...item, account:{...item.account,id:'2222', name:'Второй'}}]);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  const selector = await screen.findByRole('combobox', {name:'Брокерский счёт'});
  expect(selector).toHaveValue('all');
  const summary = screen.getByLabelText('Снимок портфеля');
  expect(within(summary).getByText(/1\s000 ₽/)).toBeInTheDocument();
  const balances = await within(summary).findByRole('button', {name: 'Есть расхождения'});
  expect(balances).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(balances);
  expect(within(summary).getByRole('columnheader', {name: 'Дата импорта'})).toBeVisible();
  fireEvent.click(within(summary).getByRole('button', {name: 'Первый · 1111'}));
  expect(selector).toHaveValue('1111');
  expect(within(summary).queryByRole('table')).toBeNull();
  expect(within(summary).getByText('500 ₽')).toBeInTheDocument();
});

it('показывает последние 12 месяцев и позволяет открыть всю историю без второго списка периодов', async () => {
  const deposit = {id: 'dep', date: '2024-01-01', time: '2024-01-01', type: 'deposit' as const,
    amount: 1000, quantity: 0, ticker: '', code: '', note: ''};
  const item: Import = {account: {id: 'long', name: 'Основной', closed: false}, asOf: '2026-12-15',
    instruments: {}, notices: [], operations: [deposit], broker: {cash: 1000, total: 1000, positions: {}, foreign: false}};
  (savedAccounts as jest.Mock).mockResolvedValue([item]);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  await screen.findByRole('combobox', {name: 'Брокерский счёт'});
  const periods = within(screen.getByRole('group', {name: 'Период'}));
  expect(periods.getByRole('button', {name: '12 мес.', pressed: true})).toBeVisible();
  expect(screen.queryByRole('combobox', {name: 'Период'})).toBeNull();
  const summary = within(screen.getByLabelText('Снимок портфеля'));
  expect(await summary.findByText('16.12.2025 – 15.12.2026')).toBeVisible();
  fireEvent.click(periods.getByRole('button', {name: 'Всё время'}));
  expect(summary.getByText('01.01.2024 – 15.12.2026')).toBeVisible();
  fireEvent.click(periods.getByRole('button', {name: '12 мес.'}));
  fireEvent.click(screen.getByRole('button', {name: 'Предыдущий день'}));
  expect(summary.getByText('15.12.2025 – 14.12.2026')).toBeVisible();
});

it('применяет группу счетов и диапазон при переходе между аналитическими разделами', async () => {
  const accounts:Import[]=['Первый','Второй','Третий'].map((name,i)=>({
    account:{id:'test'+i,name,closed:false},asOf:'2026-12-09',instruments:{},notices:[],
    broker:{cash:100*(i+1),total:100*(i+1),positions:{},foreign:false},operations:[
      {id:'deposit',date:'2026-12-01',time:'2026-12-01',type:'deposit',amount:100*(i+1),quantity:0,ticker:'',code:'',note:''}
    ]
  }));
  (savedAccounts as jest.Mock).mockResolvedValue(accounts);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  const selector=await screen.findByRole('combobox',{name:'Брокерский счёт'});
  fireEvent.change(selector,{target:{value:'group'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/Второй/}));
  expect(within(screen.getByLabelText('Снимок портфеля')).getAllByText('400 ₽').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button', {name: 'Свой период'}));
  fireEvent.change(screen.getByLabelText('Начало периода'),{target:{value:'2026-12-03'}});
  const nav=screen.getByRole('navigation',{name:'Детали портфеля'});
  for(const [tab,title] of [['Обзор','Сверка прибыли за период'],['Дивиденды и купоны','Фактические выплаты'],
    ['Налоги','Налоговая сверка'],['Диверсификация','Распределение капитала'],['Операции','Журнал операций']]) {
    fireEvent.click(within(nav).getByRole('button',{name:tab}));
    expect(screen.getByRole('heading',{name:title})).toBeInTheDocument();
    expect(screen.getByLabelText('Начало периода')).toHaveValue('2026-12-03');
  }
});

it('открывает FIFO продажи в журнале и переключается из журнала к карточке в истории', async () => {
  const operations: Import['operations'] = [
    {id: 'deposit', date: '2026-12-01', time: '2026-12-01', type: 'deposit', amount: 100, quantity: 0, ticker: '', code: '', note: ''},
    {id: 'buy', date: '2026-12-02', time: '2026-12-02', type: 'buy', amount: 100, quantity: 1, ticker: 'A', code: '', note: ''},
    {id: 'sell', date: '2026-12-03', time: '2026-12-03', type: 'sell', amount: 123, quantity: 1, ticker: 'A', code: '', note: ''},
  ];
  const account: Import = {account: {id: 'test', name: 'Тест', closed: false}, asOf: '2026-12-09',
    instruments: {}, notices: [], operations, broker: {cash: 123, total: 123, positions: {}, foreign: false}};
  (savedAccounts as jest.Mock).mockResolvedValue([account]);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  await screen.findByRole('combobox', {name: 'Брокерский счёт'});
  const nav = screen.getByRole('navigation', {name: 'Детали портфеля'});
  fireEvent.click(within(nav).getByRole('button', {name: 'Операции'}));
  fireEvent.click(screen.getByRole('button', {name: 'Продажа'}));
  expect(screen.getByText('Себестоимость FIFO с комиссией покупки').parentElement).toHaveTextContent('100 ₽');
  fireEvent.click(screen.getByRole('button', {name: 'История закрытых позиций'}));
  expect(screen.getByRole('button', {name: 'История закрытых позиций'})).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', {name: /Закрыта 03.12.2026/}));
  expect(screen.getByText('Чистая прибыль').parentElement).toHaveTextContent('+23 ₽');
  fireEvent.click(screen.getByRole('button', {name: 'С начала года'}));
  expect(screen.getByRole('button', {name: 'С начала года'})).toHaveAttribute('aria-pressed', 'true');
});

it('показывает результат доступных счетов за выбранные даты и отделяет более короткий участок', async () => {
  const date = '2026-12-07';
  const deposit = {id: 'dep', date, time: date, type: 'deposit' as const, amount: 1000,
    quantity: 0, ticker: '', code: '', note: ''};
  const known: Import[] = ['1', '2', '3', '4'].map(id => ({
    account: {id, name: id, closed: false}, asOf: '2026-12-09', notices: [], instruments: {},
    operations: [deposit, {...deposit, id: 'buy', type: 'buy', ticker: 'SU26254RMFS1', quantity: 1}],
    broker: {cash: 0, total: 1020, positions: {SU26254RMFS1: 1}, foreign: false},
  }));
  const unknown: Import = {account: {id: '5', name: 'С валютой', closed: false}, asOf: '2026-12-09',
    broker: {cash: 20, total: 500, positions: {SU26238RMFS4: 1}, foreign: true}, notices: [], instruments: {},
    operations: [{...deposit, id: 'fx', ticker: 'SU26238RMFS4', type: 'unmapped', date: '2026-12-01', time: '2026-12-01',
      note: 'Операция в валюте или с производным инструментом'}]};
  (savedAccounts as jest.Mock).mockResolvedValue([...known, unknown]);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  await screen.findByRole('combobox', {name: 'Брокерский счёт'});
  const summary = screen.getByLabelText('Снимок портфеля');
  const profit = within(summary).getByText('Прибыль за период').parentElement!;
  expect(profit).toHaveTextContent('—');
  const partial = await within(summary).findByText(/Доступный участок.*4 из 5 счетов/);
  expect(partial).not.toBeVisible();
  fireEvent.click(within(summary).getByRole('button', {name: 'Неполные данные'}));
  expect(partial).toBeVisible();
  fireEvent.click(screen.getByRole('button', {name: 'Свой период'}));
  fireEvent.change(screen.getByLabelText('Начало периода'), {target: {value: date}});
  expect(profit).toHaveTextContent('+80 ₽');
  expect(within(summary).getByText('+80 ₽')).toBeInTheDocument();
  expect(within(summary).getByText('+2%')).toBeInTheDocument();
  expect(within(summary).getAllByText('За период · 4 из 5 счетов')).toHaveLength(2);
  expect(screen.getByText(/запросов осталось 1/)).toBeInTheDocument();
  expect(screen.getByRole('button', {name: 'Обновить импорт'})).toBeInTheDocument();
  const trend = screen.getByRole('region', {name: 'Динамика портфеля'});
  fireEvent.click(within(trend).getByRole('button', {name: 'Рост, %'}));
  expect(within(trend).getByText(/Доходность · 4 из 5 счетов/)).toBeInTheDocument();
  fireEvent.click(within(screen.getByRole('navigation', {name: 'Детали портфеля'})).getByRole('button', {name: 'Доходность'}));
  const returns = screen.getByRole('heading', {name: 'Доходность инвестора и стратегии'}).closest('section')!;
  const benchmark = within(returns).getByRole('region', {name: 'Сравнение с MCFTR'});
  expect(within(benchmark).getByText(/4 из 5 счетов/)).toBeInTheDocument();
  const profitRow = within(benchmark).getByRole('row', {name: /Прибыль за период/});
  expect(within(profitRow).getAllByRole('cell')[0]).toHaveTextContent('+80 ₽');
  expect(within(profitRow).getAllByRole('cell')[2]).toHaveTextContent('—');
  expect(within(returns).getByText('TWR за период').parentElement).toHaveTextContent('+2%');
});

it('добавляет биржевую историю фонда к сохранённому коду брокера и получает полную оценку пяти счетов', async () => {
  const date = '2026-12-07';
  const dep = {id: 'dep', date, time: date, type: 'deposit' as const, amount: 150,
    quantity: 0, ticker: '', code: '', note: ''};
  const accounts = ['1', '2', '3', '4', '5'].map<Import>(id => ({
    account: {id, name: id, closed: false}, asOf: '2026-12-09', notices: [], instruments: {},
    operations: id === '1' ? [dep, {...dep, id: 'buy', type: 'buy', ticker: 'TCS70A106DL2', quantity: 1}] : [dep],
    broker: {cash: id === '1' ? 0 : 150, total: id === '1' ? 170 : 150,
      positions: Object.fromEntries(id === '1' ? [['TCS70A106DL2', 1]] : []), foreign: false},
  }));
  (savedAccounts as jest.Mock).mockResolvedValue(accounts);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  const summary = screen.getByLabelText('Снимок портфеля');
  expect(await within(summary).findByText('+20 ₽')).toBeInTheDocument();
  const trend = screen.getByRole('region', {name: 'Динамика портфеля'});
  await waitFor(() => expect(within(trend).queryByText(/полная оценка на/)).toBeNull());
  const nav = screen.getByRole('navigation', {name: 'Детали портфеля'});
  fireEvent.click(within(nav).getByRole('button', {name: 'Активы'}));
  const fund = screen.getByRole('button', {name: /Т-Капитал Денежный рынок/});
  expect(fund.querySelector('img')).toHaveAttribute('src', 'tmon.webp');
  fireEvent.click(within(nav).getByRole('button', {name: 'Диверсификация'}));
  fireEvent.change(screen.getByLabelText('Группировка'), {target: {value: 'sector'}});
  expect(screen.getByText('Денежный рынок')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Группировка'), {target: {value: 'kind'}});
  expect(screen.getByText('Биржевые фонды')).toBeInTheDocument();
});

it('открывает оценку Грэма на демонстрационном портфеле', async () => {
  (savedAccounts as jest.Mock).mockResolvedValue([]);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  fireEvent.click(await screen.findByRole('button',{name:'Оценка по Грэму'}));
  expect(await screen.findByText('Баланс по Грэму')).toBeInTheDocument();
  expect(screen.getAllByText(/Оценено 4 из 4/)).toHaveLength(2);
  expect(screen.getByText('Акций больше 75%')).toBeInTheDocument();
  expect(await screen.findByText('Цель по рынку · 50% акций / 50% защиты')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/Допускаю долю акций/));
  expect(screen.getByText('Цель по рынку · 75% акций / 25% защиты')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'25 / 75'}));
  expect(screen.getByText('Ручной сценарий · 25% акций / 75% защиты')).toBeInTheDocument();
});

it('сразу показывает снимок и строит график, даже если биржа задерживает ответ по ОФЗ', async () => {
  const account: Import = {
    account: {id: 'slow-bond', name: 'Основной', closed: false}, asOf: '2026-12-09', notices: [], instruments: {},
    operations: [{id: 'buy', type: 'buy', date: '2026-12-07', time: '2026-12-07',
      amount: 900, ticker: 'SU26238RMFS4', quantity: 1, code: '', note: ''}],
    broker: {cash: 123, total: 1123, positions: {SU26238RMFS4: 1}, foreign: false},
  };
  (savedAccounts as jest.Mock).mockResolvedValue([account]);
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
  await screen.findByLabelText('Брокерский счёт');
  expect(screen.getByLabelText('Снимок портфеля')).toHaveTextContent('1 123 ₽');
  expect(screen.queryByText('Демо-портфель', {selector: 'span'})).toBeNull();
  expect(await screen.findByRole('region', {name: 'Динамика портфеля'}, {timeout: 2000})).toBeInTheDocument();
  expect(screen.getByText(/запросов осталось 1/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Активы'}));
  const bond = screen.getByRole('button', {name: /ОФЗ 26238/});
  expect(bond.querySelector('.is-government img')).toHaveAttribute('src', 'minfin.webp');
});

it('не запрашивает данные по тикерам из отчёта, общие цены получает без параметров', async () => {
  const account: Import = {
    account:{id:'local-xlsx', name:'Локальный отчёт', closed:false}, source:'report', localSync:false,
    asOf:'2026-03-03', notices:[], broker:{cash:400,positions:{SBER:2},foreign:false},
    instruments:{SBER:{id:null,source:'report',name:'Сбер',issuer:'SBER',kind:'share',sector:null,prices:[],splits:[]}},
    operations:[
      {type:'deposit',id:'1',date:'2026-03-01',time:'2026-03-01',amount:1000,quantity:0,ticker:'',code:'',note:''},
      {type:'buy',id:'2',date:'2026-03-02',time:'2026-03-02',amount:600,quantity:2,ticker:'SBER',code:'',note:''}
    ]
  };
  (savedAccounts as jest.Mock).mockResolvedValue([account]);
  const api=jest.requireMock('./api');
  const market=jest.spyOn(api,'fetchPortfolioMarket');
  const fund=jest.spyOn(api,'fetchFundMarket');
  const original=global.fetch;
  const fetchMock=jest.fn().mockResolvedValue({ok:true,json:async()=>({SBER:{sector:'financial',prices:[['2026-03-03',350]],splits:[]}})});
  global.fetch=fetchMock;
  try {
    render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
    await screen.findByLabelText('Брокерский счёт');
    const nav=within(screen.getByRole('navigation',{name:'Детали портфеля'}));
    fireEvent.click(nav.getByRole('button',{name:'Активы'}));
    expect(document.querySelector('img[src*="SBER"]')).toBeNull();
    fireEvent.click(nav.getByRole('button',{name:'Налоги'}));
    expect(screen.getByText('Налоговый резерв')).toBeVisible();
    expect(screen.getByText('Чистая прибыль после налогов')).toBeVisible();
    expect(market).not.toHaveBeenCalled();
    expect(fund).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:/Загрузить котировки всего рынка/}));
    await screen.findByText(/Добавлена общая история/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/market\/daily-prices$/),
      expect.objectContaining({credentials:'omit',referrerPolicy:'no-referrer'}));
    expect(screen.getByLabelText('Снимок портфеля')).toHaveTextContent('1 100 ₽');
  } finally {
    global.fetch=original;
    market.mockRestore();
    fund.mockRestore();
  }
});
