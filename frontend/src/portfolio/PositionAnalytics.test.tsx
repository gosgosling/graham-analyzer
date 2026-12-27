import { fireEvent, render, screen, within } from '@testing-library/react';
import { PositionAnalytics } from './PositionAnalytics';
import { demoPortfolio } from './demo';
import { buildLedger, type Operation } from './ledger';

const controls = { scope: 'open' as const, period: 'Всё время', onScope: jest.fn() };

function expandLukoil() {
  const button = screen.getByRole('button', {name: /ЛУКОЙЛ/});
  if (button.getAttribute('aria-expanded') === 'false') fireEvent.click(button);
  return button;
}

it('открывает первую бумагу в классическом списке и меняет разбор по выбору пользователя', () => {
  const day = '2026-12-09';
  const {account, market} = demoPortfolio(day);
  market.instruments.LKOH.logoUrl = 'https://example.test/issuer.png';
  const {positions} = buildLedger(account.operations, market, day);
  render(<PositionAnalytics {...controls} accounts={[account]} market={market} day={day} positions={positions} />);

  const button = screen.getByRole('button', {name: /ЛУКОЙЛ/});
  const logo = button.querySelector('img');
  expect(logo).toHaveAttribute('src', expect.stringContaining('/logos/LKOH.png'));
  fireEvent.error(logo!);
  expect(logo).toHaveAttribute('src', 'https://example.test/issuer.png');
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('button', {name: /Сбербанк/})).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Вложено', {selector: '.pf-invest-summary span'})).toBeInTheDocument();
  expect(screen.getByRole('heading', {name: 'Сбербанк'})).toBeInTheDocument();
  expandLukoil();
  const card = screen.getByRole('complementary', {name: 'Карточка бумаги'});
  expect(button).toHaveAttribute('aria-controls', card.id);
  expect(button.closest('article')).not.toContainElement(card);
  expect(within(card).getByText('Доходность, партии и операции').parentElement).not.toHaveAttribute('open');
  expect(within(card).queryByRole('slider')).toBeNull();

  fireEvent.click(within(card).getByRole('button', {name: 'Позиция'}));
  expect(within(card).getByText('Себестоимость остатка FIFO')).toBeInTheDocument();
  expect(within(card).getByText('Рыночная цена')).toBeInTheDocument();
  expect(within(card).queryByRole('slider')).toBeNull();
  fireEvent.click(within(card).getByRole('button', {name: 'Налоги'}));
  expect(within(card).getByText('Удержано налогов по бумаге')).toBeInTheDocument();
  expect(within(card).queryByText(/симулятор|сценарий|моделирование/i)).toBeNull();
});

it('учитывает только прирост за год при продаже прошлогодней партии', () => {
  const day = '2026-12-09';
  const { account, market } = demoPortfolio(day);
  const buy = { ...account.operations[0], type: 'buy' as const, date: '2025-12-30', ticker: 'LKOH', quantity: 1, amount: 100 };
  account.operations = [buy, { ...buy, id: 'sale', type: 'sell', date: day, amount: 200 }];
  market.instruments.LKOH.prices = [['2025-12-31', 150]];
  const { rerender } = render(<PositionAnalytics {...controls} accounts={[account]} market={market} day={day} scope="closed" positions={[]} />);
  const card = expandLukoil();
  expect(document.querySelector('.pf-profit-line')).toHaveTextContent('+100 ₽');
  rerender(<PositionAnalytics {...controls} accounts={[account]} market={market} day={day} positions={[]} scope="closed" start='2026-01-01' period="2026 год" />);
  expect(document.querySelector('.pf-profit-line')).toHaveTextContent('+50 ₽');
  expect(screen.getByText('Изменение нереализованной прибыли').closest('dt')?.parentElement).toHaveTextContent('−50 ₽');
  fireEvent.click(card);
  expect(screen.queryByText('Чистая прибыль')).toBeNull();
});

it('показывает карточку со скриншота и переносит её в историю после полной продажи', () => {
  const end = '2026-12-09';
  const { account, market } = demoPortfolio(end);
  const event = (id: string, type: Operation['type'], amount: number, quantity = 0, date = '2026-12-08'): Operation =>
    ({id, date, time: date, ticker: 'LKOH', type, amount, quantity, code: '', note: ''});
  account.operations = [
    event('buy', 'buy', 10000, 10, '2025-12-29'), event('sell', 'sell', 7200, 4),
    event('div', 'dividend', 500), event('fee', 'fee', 50), event('tax', 'tax', 100),
  ];
  market.instruments.LKOH.prices = [['2025-12-31', 1500], ['2026-12-08', 1700]];
  const position = buildLedger(account.operations, market, '2026-12-08').positions;
  const {rerender} = render(<PositionAnalytics {...controls} accounts={[account]} market={market} day="2026-12-08" positions={position} />);
  const openRow = expandLukoil().closest('article')!;
  const amounts = openRow.querySelector('.pf-asset-amounts');
  expect(amounts).toHaveTextContent('6 000 ₽');
  expect(amounts?.querySelector('b')).toHaveTextContent('10 200 ₽');
  const open = screen.getByRole('complementary', {name: 'Карточка бумаги'});
  expect(within(open).getByText('Дивиденды', {selector: 'summary'})).toBeInTheDocument();
  expect(within(open).queryByText('Купоны', {selector: 'summary'})).toBeNull();
  expect(open.querySelector('.pf-profit-line')).toHaveTextContent('+7 750 ₽');
  const tracks = Array.from(open.querySelectorAll<HTMLElement>('.pf-component-track i'));
  expect(tracks[1]).toHaveStyle({width: '100%'});
  fireEvent.click(within(open).getByRole('button', {name: 'Шкала со знаком'}));
  expect(tracks[1]).toHaveStyle({width: '50%'});

  const full = {...account, operations: [...account.operations, event('exit', 'sell', 10200, 6, end)]};
  rerender(<PositionAnalytics {...controls} accounts={[full]} market={market} day={end} positions={[]} />);
  expect(screen.queryByRole('button', {name: /ЛУКОЙЛ/})).toBeNull();
  rerender(<PositionAnalytics {...controls} scope="closed" accounts={[full]} market={market} day={end} positions={[]} />);
  const closedRow = expandLukoil().closest('article')!;
  expect(closedRow).toHaveTextContent('Закрыта 09.12.2026');
  expect(closedRow).toHaveTextContent('17 400 ₽');
  const closed = screen.getByRole('complementary', {name: 'Карточка бумаги'});
  expect(closed.querySelector('.pf-profit-line')).toHaveTextContent('+7 750 ₽');
  expect(within(closed).queryByRole('slider')).toBeNull();
  fireEvent.click(within(closed).getByRole('button', {name: 'Позиция'}));
  expect(closed).toHaveTextContent('Позиция закрыта 09.12.2026');
  fireEvent.click(within(closed).getByRole('button', {name: 'Налоги'}));
  expect(within(closed).getByText('Удержано налогов по бумаге')).toBeInTheDocument();
});

it('показывает стоимость из снимка и частичный результат при отсутствующей котировке одной бумаги', () => {
  const day = '2026-12-09';
  const {account, market} = demoPortfolio(day);
  account.account.id = 'fixture';
  account.operations = [
    { ...account.operations[0], id: 'buy-lkoh', type: 'buy', ticker: 'LKOH', quantity: 1, amount: 4600 },
    { ...account.operations[0], id: 'buy-sber', type: 'buy', ticker: 'SBER', quantity: 2, amount: 500 },
  ];
  account.broker = {cash: 300, cashValue: 1300, total: 7000, positions: {LKOH: 1, SBER: 2}, foreign: true};
  const holdings = [
    {ticker: 'LKOH', instrument: market.instruments.LKOH, quantity: 1, price: 5200, value: 5200, quoteDate: day, stale: false},
    {ticker: 'SBER', instrument: market.instruments.SBER, quantity: 2, price: null, value: null, quoteDate: null, stale: false},
  ];
  const {rerender} = render(<PositionAnalytics {...controls} accounts={[account]} market={market} day={day} positions={holdings} />);
  expect(screen.getByText('Стоимость позиций').parentElement).toHaveTextContent('5 700 ₽');
  expect(screen.getByText('Прибыль по рассчитанным бумагам').parentElement).toHaveTextContent('+600 ₽');
  expect(screen.getByText(/рассчитано 1 из 2/)).toBeInTheDocument();

  const oldImport = {...account, broker: {...account.broker, total: null}};
  rerender(<PositionAnalytics {...controls} accounts={[oldImport]} market={market} day={day} positions={holdings} />);
  expect(screen.getByText('Стоимость оценённых позиций').parentElement).toHaveTextContent('5 200 ₽');
  expect(screen.getByText(/Оценено 1 из 2/)).toBeInTheDocument();
});

it('показывает себестоимость открытого остатка из снимка даже при недостающих партиях', () => {
  const day = '2026-12-09';
  const {account, market} = demoPortfolio(day);
  account.account.id = 'fixture';
  account.operations = [];
  account.broker = {cash: 0, total: 5200, positions: {LKOH: 1}, fifoCosts: {LKOH: 4900}, foreign: false};
  const holdings = [
    {ticker: 'LKOH', instrument: market.instruments.LKOH, quantity: 1, price: 5200, value: 5200, quoteDate: day, stale: false},
  ];
  render(<PositionAnalytics {...controls} accounts={[account]} market={market} day={day} positions={holdings} />);
  const row = expandLukoil();
  expect(row.querySelector('.pf-asset-amounts')).toHaveTextContent('4 900 ₽');
  const panel = screen.getByRole('complementary', {name: 'Карточка бумаги'});
  expect(within(panel).getByText('Чистая прибыль').parentElement).toHaveTextContent('—');
  fireEvent.click(within(panel).getByRole('button', {name: 'Позиция'}));
  expect(within(panel).getByText('Себестоимость остатка по данным брокера').parentElement).toHaveTextContent('4 900 ₽');
  expect(within(panel).getByText('+300 ₽')).toBeInTheDocument();
});

it('отделяет оценку НДФЛ с продаж ЛУКОЙЛа от фактических удержаний и не списывает её повторно', () => {
  const day = '2026-12-09';
  const {account,market} = demoPortfolio(day);
  const op = (id:string, type:Operation['type'], amount:number, code=''): Operation =>
    ({id,date:day,time:day,ticker:'LKOH',type,amount,quantity:1,code,note:''});
  account.operations = [op('buy','buy',10000),op('sell','sell',13093.5),op('div','tax',1869,'DIVIDEND_TAX')];
  const props = {...controls,scope:'closed' as const,day,market,positions:[]};
  const {rerender}=render(<PositionAnalytics {...props} accounts={[account]}/>);
  expandLukoil();
  const panel=()=>screen.getByRole('region',{name:'НДФЛ с продаж бумаги'});
  expect(panel()).toHaveTextContent('Нет разбивки');
  expect(panel()).toHaveTextContent('−402,16 ₽');
  expect(document.querySelector('.pf-profit-line')).toHaveTextContent('+1 224,5 ₽');
  const updated={...account,operations:[...account.operations,op('sell-fee','fee',10),op('tax','tax',120,'TAX_SALE')]};
  rerender(<PositionAnalytics {...props} accounts={[updated]}/>);
  expect(panel()).toHaveTextContent('−120 ₽');
  expect(panel()).toHaveTextContent('−400,86 ₽');
  expect(document.querySelector('.pf-profit-line')).toHaveTextContent('+1 094,5 ₽');
  fireEvent.click(screen.getByRole('button',{name:'Налоги'}));
  expect(panel()).toHaveTextContent('−400,86 ₽');
});
