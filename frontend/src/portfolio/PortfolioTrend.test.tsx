import { fireEvent, render, screen, within } from '@testing-library/react';
import { PortfolioTrend } from './PortfolioDashboard';
import { useBenchmarkSettings } from './BenchmarkComparison';
import { blankFlows, EMPTY_MARKET, type Day, type Market } from './ledger';
import { capitalComparison } from './analysisSeries';

function Trend(props: Omit<React.ComponentProps<typeof PortfolioTrend>, 'benchmark'>) {
  const benchmark = useBenchmarkSettings(props.start);
  return <PortfolioTrend {...props} benchmark={benchmark} />;
}

jest.mock('react-router-dom', () => ({Link: 'a'}), {virtual: true});
jest.mock('recharts', () => {
  const {cloneElement} = jest.requireActual('react');
  return {
    ...jest.requireActual('recharts'),
    ResponsiveContainer: ({children}: {children: React.ReactElement}) => cloneElement(children, {width: 900, height: 330}),
  };
});

function day(date: string, value: number, scope?: string): Day {
  return {date, cash: 0, priced: value, nav: scope ? null : value,
    valued: scope ? value : undefined, valuedScope: scope,
    valuedFlows: scope ? {inflow: 0, outflow: 0} : undefined,
    previousNav: null, rate: null, pnl: null, missing: 0, stale: 0, issues: 0,
    securitiesIn: 0, securitiesOut: 0, flows: blankFlows(), operations: []};
}

it('рисует синюю историю по доступным оценкам, даже если полная оценка есть на одну дату', () => {
  const days = [
    day('2021-04-19', 100, 'old'), day('2021-04-20', 105, 'old'), day('2021-04-21', 110, 'old'),
    day('2026-12-07', 510_000, 'recent'), day('2026-12-08', 530_000, 'recent'), day('2026-12-09', 830_000),
  ];
  const {container} = render(<Trend days={days} start="2021-04-19" recent={[]} selected="2026-12-09"
    reliable onDay={jest.fn()} />);
  const valuePaths = container.querySelectorAll('path.recharts-line-curve[stroke="var(--color-chart-line-1)"][stroke-dasharray="3 3"]');
  expect(Array.from(valuePaths).filter(path => path.getAttribute('d')?.includes('L'))).toHaveLength(2);
  expect(container.querySelector('.recharts-reference-dot')).toBeInTheDocument();
  const chart = screen.getByRole('region', {name: 'Динамика портфеля'});
  expect(within(chart).getByText('История по доступным оценкам')).toBeInTheDocument();
  expect(within(chart).getByRole('button', {name: 'Пополнения'})).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(within(chart).getByRole('button', {name: 'Пополнения'}));
  expect(within(chart).getByText('Учтённые чистые пополнения')).toBeInTheDocument();
  fireEvent.click(within(chart).getByRole('button', {name: 'TWR'}));
  expect(within(chart).getByText(/TWR оценённой части считается/)).toBeInTheDocument();
  const returnPaths = container.querySelectorAll('path.recharts-line-curve[stroke="var(--color-success-text)"]');
  expect(Array.from(returnPaths).filter(path => path.getAttribute('d')?.includes('L'))).toHaveLength(2);
});

it('показывает MCFTR от стартовых 440 тысяч и переключает общий базис на проценты', () => {
  const start = '2026-01-01';
  const end = '2026-01-02';
  const first = {...day(start, 440_000), previousNav: 440_000, rate: 0};
  const last = {...day(end, 580_000), previousNav: 440_000, rate: .1,
    flows: {...blankFlows(), deposit: 100_000}};
  const market: Market = {...EMPTY_MARKET, benchmarks: {MCFTR: [['2025-12-30', 100], [end, 115]]}};
  const points = capitalComparison([first, last], market, start, 440_000);
  expect(points[0]).toMatchObject({indexValue: 440_000, indexGrowth: 0, portfolioReturn: 0});
  expect(points[1].indexValue).toBeCloseTo(506_000);
  expect(points[1].indexGrowth).toBeCloseTo(.15);
  expect(points[1].portfolioReturn).toBeCloseTo(40_000 / 490_000);
  const {container} = render(<Trend days={[first, last]} market={market} start={start} recent={[]} selected={end}
    reliable onDay={jest.fn()} />);
  const summary = screen.getByRole('region', {name: 'Сравнение с MCFTR'});
  expect(within(summary).getByText(/Старт индекса 440\s000 ₽/)).toBeInTheDocument();
  const capitalCells = within(within(summary).getByRole('row', {name: /Стоимость на дату/})).getAllByRole('cell');
  expect(capitalCells[0]).toHaveTextContent('580 000 ₽');
  expect(capitalCells[1]).toHaveTextContent('621 000 ₽');
  expect(capitalCells[2]).toHaveTextContent('−41 000 ₽');
  expect(capitalCells[2]).toHaveTextContent('−6,6%');
  const profitCells = within(within(summary).getByRole('row', {name: /Прибыль за период/})).getAllByRole('cell');
  expect(profitCells[0]).toHaveTextContent('+40 000 ₽');
  expect(profitCells[1]).toHaveTextContent('+81 000 ₽');
  expect(profitCells[2]).toHaveTextContent('−41 000 ₽');
  expect(within(summary).getByRole('row', {name: /Доходность за период/})).toHaveTextContent('−8,37 п.п.');
  const portfolioLine = container.querySelector('path.recharts-line-curve[stroke="var(--color-chart-line-1)"]:not([stroke-dasharray])');
  expect(portfolioLine?.getAttribute('d')).toMatch(/L/);
  expect(container.querySelector('.recharts-area-area')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Рост, %'}));
  expect(screen.getByRole('heading', {name: 'Рост стоимости'})).toBeInTheDocument();
  expect(screen.getByText('Доходность портфеля')).toBeInTheDocument();
  expect(screen.getByText('MCFTR с теми же потоками')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', {name: 'MCFTR с теми же пополнениями и выводами'}));
  expect(within(summary).getByRole('row', {name: /Прибыль за период/})).toHaveTextContent('−26 000 ₽');
  expect(within(summary).getByRole('row', {name: /Стоимость на дату/})).toHaveTextContent('+74 000 ₽');
  expect(within(summary).getByRole('row', {name: /Доходность за период/})).toHaveTextContent('−6,84 п.п.');
  expect(container.querySelector('path.recharts-line-curve[stroke="var(--color-chart-ref-line)"]')).toBeInTheDocument();
});

it('рисует синюю пунктирную линию оценок рядом со снимком брокера', () => {
  const days = [
    {...day('2026-12-08', 820_000, 'partial'), indicativeNav: 825_000},
    day('2026-12-09', 830_000),
  ];
  const {container} = render(<Trend days={days} start="2026-12-08" recent={[]} selected="2026-12-09"
    reliable onDay={jest.fn()} />);
  const line = container.querySelector('path.recharts-line-curve[stroke-dasharray="5 4"][stroke="var(--color-chart-line-1)"]');
  expect(line?.getAttribute('d')).toMatch(/L/);
  expect(screen.getByText('Весь портфель · оценка по снимку')).toBeInTheDocument();
});

it('показывает дату последнего опубликованного индекса отдельно от свежей оценки портфеля', () => {
  const days = [day('2026-12-14', 100), day('2026-12-15', 105)];
  const market: Market = {...EMPTY_MARKET, benchmarks: {MCFTR: [['2026-12-11', 100], ['2026-12-14', 101]]}};
  render(<Trend days={days} market={market} start="2026-12-14" recent={[]} selected="2026-12-15"
    reliable onDay={jest.fn()} />);
  const summary = screen.getByRole('region', {name:'Сравнение с MCFTR'});
  expect(summary).toHaveTextContent('индекс за 14.12.2026');
  expect(summary).toHaveTextContent('14.12.2026 – 15.12.2026');
});
