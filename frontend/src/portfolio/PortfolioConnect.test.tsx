import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PortfolioConnect from './DevBrokerConnect';
import { importTransactions, loadAccounts } from './api';

jest.mock('antd', () => ({ Modal: ({children}: {children: React.ReactNode}) => <>{children}</> }));
jest.mock('./api', () => ({canUseBrokerEnv: () => true, importTransactions: jest.fn(), loadAccounts: jest.fn()}));

it('сохраняет успешный импорт и повторяет запрос только для счёта с ошибкой', async () => {
  const first = {id: 'first', name: 'Основной', closed: false};
  const second = {id: 'second', name: 'Второй', closed: false};
  const onImport = jest.fn().mockResolvedValue(undefined);
  const onClose = jest.fn();

  (loadAccounts as jest.Mock).mockResolvedValue([first, second]);
  (importTransactions as jest.Mock)
    .mockResolvedValueOnce({account: first})
    .mockRejectedValueOnce(new Error('Временная ошибка брокера'))
    .mockResolvedValueOnce({account: second});

  render(<PortfolioConnect onClose={onClose} onImport={onImport} />);
  fireEvent.click(screen.getByRole('button', {name: 'Показать счета'}));
  fireEvent.click(await screen.findByRole('button', {name: 'Импортировать'}));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Сохранено счетов: 1');
  expect(alert).toHaveTextContent('Временная ошибка брокера');
  expect(onImport).toHaveBeenNthCalledWith(1, [{account: first}]);
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', {name: 'Импортировать'}));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(onImport).toHaveBeenNthCalledWith(2, [{account: second}]);
  expect((importTransactions as jest.Mock).mock.calls.map(call => call[1])).toEqual(['first', 'second', 'second']);
});
