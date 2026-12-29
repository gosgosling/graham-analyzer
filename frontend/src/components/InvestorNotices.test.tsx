import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CompanyNotices } from './InvestorNotices';
import DividendCellEditor from './DividendCellEditor';
import { publishDividendCell, publishNotices } from '../services/companies.api';
import type { Company } from '../types';

jest.mock('../services/companies.api', () => ({ publishNotices: jest.fn(), publishDividendCell: jest.fn() }));
jest.mock('react-router-dom', () => ({ Link: 'a' }), { virtual: true });
jest.mock('@rc-component/picker/locale/en_US', () => jest.requireActual('@rc-component/picker/lib/locale/en_US'), { virtual: true });
jest.mock('@rc-component/picker/generate/dayjs', () => jest.requireActual('@rc-component/picker/lib/generate/dayjs'), { virtual: true });

beforeAll(() => {
  Object.defineProperty(window, "ResizeObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
  Object.defineProperty(window, "matchMedia", { configurable: true, value: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
});

const company = {
  id: 84, ticker: 'PLZL',
  investor_notices: { messages: [{ kind: 'warning', text: 'Риск снижения выплат', source: null }], dividend_pause: 'Пауза до 2030 года' },
} as Company;

test('у читателя нет карандаша', () => {
  render(<CompanyNotices company={company} admin={false} />);
  expect(screen.getByText('Риск снижения выплат')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

test('редактор комментариев сохраняет только сообщения', async () => {
  (publishNotices as jest.Mock).mockResolvedValue(company);
  render(<QueryClientProvider client={new QueryClient()}><CompanyNotices company={company} admin /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: /Редактировать комментарии/ }));
  expect(screen.queryByText('Нет выплат ×')).toBeNull();
  fireEvent.click(screen.getByText('Сохранить и опубликовать'));
  await waitFor(() => expect(publishNotices).toHaveBeenCalledWith(84, { messages: company.investor_notices?.messages }));
});

test('отмена отметки LTM не меняет другие периоды', async () => {
  (publishDividendCell as jest.Mock).mockResolvedValue(company);
  render(<QueryClientProvider client={new QueryClient()}>
    <DividendCellEditor company={company} period="ltm" close={jest.fn()} />
  </QueryClientProvider>);
  expect(screen.getByDisplayValue('Пауза до 2030 года')).toBeInTheDocument();
  fireEvent.click(screen.getByText('По расчёту'));
  fireEvent.click(screen.getByText('Сохранить'));
  await waitFor(() => expect(publishDividendCell).toHaveBeenCalledWith(84, 'ltm', null));
});
