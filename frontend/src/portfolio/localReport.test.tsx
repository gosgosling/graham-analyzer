import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { strToU8, zipSync } from 'fflate';
import { parseReport } from './localReport';
import PortfolioConnect from './PortfolioConnect';
import { investmentRows } from './investmentRows';
import { taxReserve } from './taxReserve';

jest.mock('antd', () => ({ Modal: ({children}: {children: React.ReactNode}) => <>{children}</> }));
jest.mock('./api', () => ({canUseBrokerEnv: () => false}));

const header = ['Дата заключения','Время','Вид сделки','Код актива','Количество','Сумма сделки','Комиссия брокера','Валюта расчётов'];
const cash = ['Дата','Операция','Сумма зачисления','Сумма списания','Примечание'];
const rows = [
  ['Отчет о сделках и операциях за период 01.01.2025 - 30.06.2026'], ['Клиент: Персональные данные'],
  header,
  ['02.01.2025','10:00','Покупка','LKOH','2','100 000','20','RUB'],
  ['01.05.2025','10:00','Продажа','LKOH','1','80 000','0','RUB'],
  ['01.02.2026','10:00','Продажа','LKOH','1','80 020','10','RUB'],
  ['01.01.2026','10:00','Покупка','SBER','1','10000','0','RUB'],
  ['01.02.2026','10:00','Продажа','SBER','1','30000','0','RUB'],
  ['01.01.2026','10:00','Покупка','GAZP','1','50000','0','RUB'],
  ['01.02.2026','10:00','Продажа','GAZP','1','10000','0','RUB'],
  ['RUB'],cash,['01.01.2025','Пополнение счета','200000','','Персональные данные'],
  ['01.02.2026','Комиссия за сделки','','10'],['02.02.2026','Налог (дивиденды)','','400'],
  ['02.02.2026','НДФЛ с продаж','','100'],['03.02.2026','Налог','','500'],
];
function estimate(input: string[][], deduction=0, confirmed?:number) {
  const account=parseReport(input);
  const market={instruments:account.instruments,benchmarks:{}};
  const data=investmentRows([account],market,account.asOf,[],'2026-06-01');
  return taxReserve([account],data.rows,market,account.asOf,deduction,confirmed);
}
it('сальдирует с января, включая продажи до выбранного периода и комиссии прошлогодних лотов',()=>{
  expect(estimate(rows)).toMatchObject({result:10000,accrued:1300,reserve:1200,ambiguous:true});
  expect(estimate(rows,1000,600).reserve).toBe(570);
  expect(estimate(rows,0,5000).reserve).toBe(0);
  expect(estimate(rows.map(r=>r.map(v=>v==='80 020'?'2480020':v))).accrued).toBe(313500);
  expect(estimate(rows.map(r=>r.map(v=>v==='80 020'?'100':v))).reserve).toBe(0);
});
it('отклоняет чужой формат, иностранную валюту и ненулевые входящие остатки',()=>{
  expect(()=>parseReport([])).toThrow(/разделы/);
  expect(()=>parseReport([...rows,['USD'],cash,['01.01.2026','Пополнение счета','50']])).toThrow(/рублёвые/);
  expect(()=>parseReport([...rows,['Код актива','Входящий остаток'],['SBER','4']])).toThrow(/входящие/);
});
it('читает локальную книгу, запрашивает подтверждение и не сохраняет личные поля',async()=>{
  const xml='<worksheet><sheetData>'+rows.map(r=>'<row>'+r.map(v=>'<c t="inlineStr"><is><t>'+v+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
  const bytes=zipSync({'xl/worksheets/sheet1.xml':strToU8(xml)});
  const onImport=jest.fn().mockResolvedValue(undefined);
  render(<PortfolioConnect onImport={onImport} onClose={jest.fn()}/>);
  expect(screen.getByText(/Отчёт и сделки остаются на вашем устройстве/)).toBeVisible();
  expect(screen.queryByText(/токен/i)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Брокерский отчёт/),{target:{files:[{name:'report.xlsx', size:bytes.length,arrayBuffer:async()=>bytes.buffer}]}});
  const save=await screen.findByText('Импортировать отчёт');
  expect(onImport).not.toHaveBeenCalled();
  fireEvent.click(save);
  await waitFor(()=>expect(onImport).toHaveBeenCalledTimes(1));
  expect(onImport.mock.calls[0][0][0]).toMatchObject({source:'report',localSync:false});
  expect(JSON.stringify(onImport.mock.calls)).not.toContain('Персональные данные');
});
