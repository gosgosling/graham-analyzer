import { dateLabel, rub, signedRub, tone, units } from './format';
import type { FifoSale } from './positionResult';

export function TradeDetails({sale}: {sale: FifoSale}) {
  const net = sale.valid ? sale.proceeds - sale.cost - sale.fees : null;
  return <div className="pf-trade-detail">
    <dl className="ca-ledger pf-ledger">
      <div><dt>Количество</dt><dd>{sale.quantity > 0 ? units(sale.quantity) : '—'}</dd></div>
      <div><dt>Цена за бумагу по сумме операции</dt><dd>{rub(sale.quantity > 0 ? sale.proceeds / sale.quantity : null)}</dd></div>
      <div><dt>Выручка</dt><dd>{rub(sale.proceeds)}</dd></div>
      <div><dt>Комиссия продажи</dt><dd>{rub(sale.sellFee)}</dd></div>
      <div><dt>Себестоимость FIFO с комиссией покупки</dt><dd>{rub(sale.valid ? sale.cost + sale.fees - sale.sellFee : null)}</dd></div>
      <div><dt>Экономический результат после связанных комиссий</dt><dd className={tone(net)}>{signedRub(net)}</dd></div>
    </dl>
    {sale.valid && sale.slices.length > 0 && <ul className="pf-trade-lots">
      {sale.slices.map(lot => <li key={lot.id}>{dateLabel(lot.date)} · {units(lot.quantity)} шт. · {rub(lot.cost)} + {rub(lot.fee)} комиссии покупки</li>)}
    </ul>}
    {!sale.valid && <p className="pf-footnote">Недостаточно данных для сверки списанных партий.</p>}
  </div>;
}
