import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PortfolioPage from '../pages/PortfolioPage';
import { importTransactions } from './api';
import { savedAccounts, saveRefreshedAccounts } from './storage';
import { type Import, moscowDay } from './ledger';

jest.mock('../services/market.api', () => ({ fetchMarketOverview: jest.fn() }));
jest.mock('react-router-dom', () => ({ Link: 'a' }), {virtual: true});
jest.mock('recharts', () => ({ ResponsiveContainer: () => null }));
jest.mock('./storage', () => ({...jest.requireActual('./storage'), savedAccounts: jest.fn(), saveRefreshedAccounts: jest.fn()}));
jest.mock('./api', () => ({
  canUseBrokerEnv: () => true,
  importTransactions: jest.fn(),
  fetchPortfolioMarket: async () => ({instruments: {}, benchmarks: {}}),
}));

function account(id: string, asOf: string): Import {
  return {account: {id, name: id, closed: false}, asOf, instruments: {}, notices: [],
    operations: [{id: 'dep', date: '2026-12-10', time: '2026-12-10', type: 'deposit', amount: 100,
      quantity: 0, ticker: '', code: '', note: ''}],
    broker: {cash: 100, total: 100, positions: {}, foreign: false}};
}

function show(items: Import[]) {
  (savedAccounts as jest.Mock).mockResolvedValue(items);
  (saveRefreshedAccounts as jest.Mock).mockImplementation(async (values: Import[]) =>
    new Map(values.map(value => [value.account.id, value])));
  render(<QueryClientProvider client={new QueryClient()}><PortfolioPage /></QueryClientProvider>);
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-12-15T12:00:00+03:00'));
});

afterEach(() => jest.useRealTimers());

test('сдвигает график с 12 на 15 декабря, оставляя выбранный исторический день при повторном обновлении', async () => {
  (importTransactions as jest.Mock).mockImplementation(async (_token, id) => account(id, '2026-12-15T12:00:00+03:00'));
  show([account('old','2026-12-12'),account('current','2026-12-15T11:58:00+03:00'),
    {...account('closed','2026-12-11'), account: {id:'closed',name:'Закрытый',closed:true}}]);
  await screen.findByLabelText('Брокерский счёт');
  await waitFor(() => expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-15'));
  expect(importTransactions).toHaveBeenCalledTimes(1);
  expect(importTransactions).toHaveBeenCalledWith(null, 'old', expect.any(AbortSignal));
  (importTransactions as jest.Mock).mockImplementation(async (_token, id) => account(id, '2026-12-15T12:01:00+03:00'));
  fireEvent.click(screen.getByLabelText('Предыдущий день'));
  fireEvent.click(screen.getByRole('button', {name:'Обновить'}));
  await waitFor(() => expect(importTransactions).toHaveBeenCalledTimes(3));
  expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-14');
});

test('при ошибке счёта не подменяет общую дату и даёт повторить запрос', async () => {
  (importTransactions as jest.Mock).mockRejectedValueOnce(new Error('Временно недоступен'))
    .mockResolvedValueOnce(account('old','2026-12-15T12:00:00+03:00'));
  show([account('old','2026-12-12')]);
  expect(await screen.findByRole('alert')).toHaveTextContent('Временно недоступен');
  expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-12');
  expect(saveRefreshedAccounts).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Обновить'}));
  await waitFor(() => expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-15'));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('повторно обновляет через 15 минут и при наступлении нового дня в Москве', async () => {
  jest.setSystemTime(new Date('2026-12-15T23:44:00+03:00'));
  (importTransactions as jest.Mock).mockImplementation(async () =>
    account('local', moscowDay() + (moscowDay() === '2026-12-15' ? 'T23:59:00+03:00' : 'T00:00:00+03:00')));
  show([account('local','2026-12-15T23:44:00+03:00')]);
  await screen.findByLabelText('Брокерский счёт');
  expect(importTransactions).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(15 * 60_000); });
  expect(importTransactions).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(importTransactions).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-16');
});

test('не переимпортирует счета с вручную введённым токеном', async () => {
  show([{...account('manual','2026-12-12'), localSync:false}]);
  await screen.findByLabelText('Брокерский счёт');
  expect(importTransactions).not.toHaveBeenCalled();
  expect(screen.getByText(/График доступен по 12.12.2026/)).toBeInTheDocument();
});

test('сохраняет успешное обновление, но не суммирует снимки за разные дни', async () => {
  (importTransactions as jest.Mock)
    .mockResolvedValueOnce(account('first', '2026-12-15T11:59:00+03:00'))
    .mockRejectedValueOnce(new Error('Ошибка загрузки'));
  show([account('first', '2026-12-12'), account('second', '2026-12-12')]);
  expect(await screen.findByRole('alert')).toHaveTextContent('second · Ошибка загрузки');
  expect(saveRefreshedAccounts).toHaveBeenCalledWith([expect.objectContaining({account: expect.objectContaining({id: 'first'})})]);
  expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-12');
  fireEvent.change(screen.getByLabelText('Брокерский счёт'), {target:{value:'first'}});
  expect(screen.getByLabelText('Конец периода')).toHaveValue('2026-12-15');
});
