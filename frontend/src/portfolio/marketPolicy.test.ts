import { marketPolicy, needsReview } from './marketPolicy';

const day = '2026-12-13';
function sample(pe:number,premium:number) {
  const row = {companies:40,pe,pe_median:null,earnings_yield:100/pe,pb:null, dividend_yield:null,cap_trln:30,
    ofz10:100/pe-premium,key_rate:null,premium};
  return {as_of:day,today:{IMOEX:{date:day,value:2000,day:null,year:null,yield:null,duration_days:null}},
    ofz10:{last_date:day,last:row.ofz10,note:null,month_average:row.ofz10},
    valuation:[...Array.from({length:10},(_,i)=>({...row,year:2016+i,pe:10})),{...row,year:'now' as const}]};
}
it.each([[8,5,75],[10,5,60],[12,5,50],[8,0,50],[10,0,50],[12,0,40],[8,-1,50],[10,-1,40],[12,-1,25]])(
  'uses PE %s and spread %s to select %s', (pe,spread,target)=>{
    expect(marketPolicy(sample(pe,spread),day,day).signal?.target).toBe(target);
  });
it('does not use a future, stale, incomplete or missing market',()=>{
  const data=sample(10,4);
  expect(marketPolicy(data,'2026-12-12',day).signal).toBeUndefined();
  expect(marketPolicy({...data,as_of:'2026-12-14'},day,day).signal).toBeUndefined();
  expect(marketPolicy({...data,valuation:data.valuation.slice(-5)},day,day).signal).toBeUndefined();
  expect(marketPolicy(undefined,day,day).signal).toBeUndefined();
  data.ofz10.last_date='2026-12-05';
  expect(marketPolicy(data,day,day).signal).toBeUndefined();
});
it('reviews the 45/55 boundaries and hard limits',()=>{
  for (const w of [.45,.55]) expect(needsReview(w,50)).toBe(true);
  expect(needsReview(.46,50)).toBe(false);
  expect(needsReview(.24,25)).toBe(true);
  expect(needsReview(.76,75)).toBe(true);
});
