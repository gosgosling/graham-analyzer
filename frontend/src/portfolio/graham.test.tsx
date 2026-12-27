import { fireEvent, render, screen } from '@testing-library/react';
import PortfolioRisk from './PortfolioRisk';
import { allocation, safety } from './graham';
import { EMPTY_MARKET, type Holding, type Import } from './ledger';
import { investmentRows } from './investmentRows';

jest.mock('react-router-dom', () => ({ Link: 'a' }), {virtual: true});
jest.mock('recharts', () => ({}));
const day = '2026-12-10';
const holding = (ticker:string, value:number, kind='share', quantity=1):Holding => ({
  ticker, instrument:{kind,id:null,name:ticker,issuer:ticker,sector:null,prices:[],splits:[]},
  value,quantity,price:value/quantity,quoteDate:day,stale:false,
});
const model = {rate:null,source:null,shifts:[0],instruments:{
  A:{references:[100],roe:15,basis:'2025'},B:{references:[200],roe:null,basis:null}
}};
it('distinguishes basket discount, market-weighted mean and missing costs',()=>{
  const result=safety([holding('A',160,'share',2),holding('B',240),holding('C',100)],model,
    new Map([['A',{averageCost:140,fifoBasis:100}]]));
  expect(result.market.margin).toBe(0);
  expect(result.market.average).toBeCloseTo(-.04);
  expect(result.market.coverage).toBe(.8);
  expect(result.entry.margin).toBe(.5);
  expect(result.entry.coverage).toBe(.32);
  expect(result.rows[0].margin).toBeCloseTo(-.2);
});
it('uses matched broker averages across accounts only on their date',()=>{
  const account=(id:string,q:number,price:number):Import=>({account:{id,name:id,closed:false},asOf:day,
    operations:[],instruments:{},notices:[],broker:{cash:0,foreign:false,positions:{A:q},averageCosts:{A:q*price},fifoCosts:{A:q*30}}});
  const accounts=[account('1',2,80),account('2',1,50)];
  const positions=[holding('A',240,'share',3)];
  const rows=investmentRows(accounts,EMPTY_MARKET,day,positions).rows;
  const costs = new Map(rows.map(r=>[r.ticker,r]));
  expect(safety(positions,model,costs).rows[0].average).toBe(30);
  expect(safety(positions,model,costs,false).rows[0].average).toBe(70);
  expect(investmentRows(accounts,EMPTY_MARKET,'2026-12-09',positions).rows).toHaveLength(0);
});
it('separates cash, money funds and other funds and suppresses incomplete weights',()=>{
  const positions=[holding('A',75),holding('D',25,'bond'),holding('TMON',100,'etf'),holding('ETF',50,'etf')];
  expect(allocation(positions,100,350,false)).toMatchObject({weight:.75,outside:250});
  expect(allocation(positions,100,350,true)).toMatchObject({weight:.25,outside:50});
  expect(allocation(positions,100,400,true).weight).toBeNull();
  positions[0].stale=true;
  expect(allocation(positions,100,350,true).weight).toBeNull();
  expect(safety(positions,model,new Map()).market.margin).toBeNull();
});
it('switches targets without creating trades',()=>{
  render(<PortfolioRisk positions={[holding('A',75),holding('D',25,'bond')]} nav={150} model={model}
    pending={false} error={false} accounts={[]} market={EMPTY_MARKET} day={day} cash={50}/>);
  expect(screen.getByText('Доля акций в пределах 25–75%')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'75 / 25'}));
  expect(screen.getByText('37,5 ₽')).toBeInTheDocument();
  expect(screen.getByText('150 ₽')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.getByText(/Ребалансировка пока не требуется/)).toBeInTheDocument();
});

it('keeps the full portfolio weight distinct from the stocks and bonds ratio',()=>{
  const positions=[holding('A',20),holding('D',35,'bond'),holding('TMON',44,'etf')];
  expect(allocation(positions,1,100,true).weight).toBe(.2);
  expect(allocation(positions,1,100,false)).toMatchObject({portfolioWeight:.2, weight:20/55});
});
it('does not silently mix broker average and FIFO',()=>{
  const positions=[holding('A',90)];
  const costs=new Map([['A',{averageCost:80,fifoBasis:null}]]);
  expect(safety(positions,model,costs).entry.margin).toBeNull();
  expect(safety(positions,model,costs,false).entry.margin).toBeCloseTo(.2);
});
