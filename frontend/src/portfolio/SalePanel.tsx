import { useState } from 'react';
import { dateLabel, rub, signedRub, units } from './format';
import type { InvestmentRow } from './investmentRows';
import { holdingRule, holdingTerm, simulateSale } from './saleModel';

export function SalePanel({row}: {row:InvestmentRow}) {
  const lots = row.r.lots.filter(l=>l.left>0);
  const names = Array.from(new Map(lots.map(l=>[l.accountId,l.account])));
  const [account,setAccount] = useState(names[0]?.[0] ?? '');
  const [form,setForm] = useState({qty:'1',price:String(row.quote ?? ''),fee:'0',base:'',rate:'',buy:String(row.quote ?? ''),buyFee:'0'});
  const [rebuy,setRebuy] = useState(false);
  const field = (key:keyof typeof form,label:string) => <label>{label}<input type="number" step="any" min="0"
    value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value})} /></label>;
  const scoped = lots.filter(l=>l.accountId===account);
  const result = row.r.complete ? simulateSale(scoped, +form.qty,+form.price,+form.fee,form.rate ? +form.rate : null,
    form.base ? +form.base : null,rebuy ? {price:+form.buy,fee:+form.buyFee} : null) : null;
  return <div>
    <div className="pf-range-controls"><label>Счёт<select value={account} onChange={e=>setAccount(e.target.value)}>
      {names.map(([id,name])=><option key={id} value={id}>{name} · {id.slice(-4)}</option>)}</select></label>
      {field('qty','Количество')}{field('price','Цена продажи, ₽')}{field('fee','Комиссия продажи, ₽')}
      {field('base','Доступная база для сальдирования, ₽')}{field('rate','Ставка сценария, %')}</div>
    <label><input type="checkbox" checked={rebuy} onChange={e=>setRebuy(e.target.checked)} />Повторная покупка того же количества</label>
    {rebuy && <div className="pf-range-controls">{field('buy','Цена повторной покупки, ₽')}{field('buyFee','Комиссия покупки, ₽')}</div>}
    {result ? <><dl className="ca-ledger pf-ledger">{[
      ['Выручка',rub(result.revenue)],['Себестоимость FIFO с комиссией покупки',rub(result.cost+result.fee)],
      ['Результат сделки до налога',signedRub(result.gain)], ['Изменение базы до льгот',signedRub(result.gain)],
      ['Изменение налога при заданных условиях',signedRub(result.taxChange)],
      ['Потенциальная экономия по заданной базе',rub(result.taxChange === null ? null : Math.max(0,-result.taxChange))],
      ['Движение денег с комиссиями до налога',signedRub(result.cash)],['Останется на счёте',units(result.remaining)+' шт.'],
      ['Новая себестоимость остатка с комиссиями',rub(result.basis)],
    ].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <p>Спишутся партии: {result.slices.map(s=>dateLabel(s.date)+' · '+units(s.quantity)+' шт.').join(', ')}.</p>
    {rebuy && <p>Новая покупка начинает новый срок владения. Разница цен и обе комиссии включены в движение денег. Более низкая себестоимость может увеличить налог при следующей продаже.</p>}</> :
      <p>Проверьте количество, цену и доступность себестоимости.</p>}
    <h4>Срок владения открытыми партиями</h4>
    {scoped.map(l=>{const t=holdingTerm(l.date,row.day);return <div key={l.id} className="pf-term">
      <span>{dateLabel(l.date)} · {units(l.left)} шт. · {t.held} дн.</span>
      <progress max={1} value={t.progress} /><span>Три года {dateLabel(t.target)} · результат при цене сценария {signedRub(+form.price > 0 ? l.left*(+form.price-l.price-l.fee/l.bought) : null)}</span>
    </div>;})}
    <p className="pf-footnote">ЛДВ: требуется проверка типа счёта, бумаги и применимости вычета. Расчёт налога использует ставку и базу сценария. <a href={holdingRule.source} target="_blank" rel="noreferrer">{holdingRule.version}</a></p>
  </div>;
}
