import { lazy, Suspense, useState } from 'react';
import { Modal } from 'antd';
import { canUseBrokerEnv } from './api';
import { readReport } from './localReport';
import { dateLabel } from './format';
import type { Import } from './ledger';

const DevBrokerConnect = process.env.NODE_ENV === 'production' ? null : lazy(() => import('./DevBrokerConnect'));

export default function PortfolioConnect(props: {
  current?: string;
  onClose: () => void;
  allowPreview?: boolean;
  onImport: (data: Import[], preview?: boolean) => Promise<void>;
}) {
  const [dev,setDev] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [report,setReport] = useState<Import>();
  const [temporary,setTemporary] = useState(false);
  if (dev && DevBrokerConnect) return <Suspense fallback={<p>Открываем подключение…</p>}><DevBrokerConnect {...props}/></Suspense>;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось импортировать отчёт.'); }
    finally { setBusy(false); }
  }
  return <Modal open onCancel={busy ? undefined : props.onClose} closable={!busy} footer={null} title="Подключить портфель" width={530}>
    <div className="pf-connect">
      <section className="pf-privacy">
        <strong>Ваш портфель принадлежит только вам.</strong>
        <p>Graham Analyzer не требует доступа к брокерскому счёту. Расчёты выполняются на вашем устройстве. Мы не получаем ваши брокерские отчёты, историю сделок и сведения о размере капитала.</p>
      </section>
      <label htmlFor="pf-report">Брокерский отчёт Т‑Инвестиций · XLSX до 10 МБ</label>
      <p>Скачайте один полный отчёт с открытия обычного счёта. Поддерживаются рублёвые акции и фонды. Не используйте отчёты с облигациями, валютой, переводами бумаг или срочными сделками.</p>
      <input id="pf-report" type="file" accept=".xlsx" disabled={busy} onChange={event=>{
        const file=event.target.files?.[0];
        event.target.value='';
        setReport(undefined);
        if (file) void run(async()=>setReport(await readReport(file)));
      }}/>
      {report && <>
        <strong>{dateLabel(report.operations[0].date)} – {dateLabel(report.asOf)} · операций с комиссиями {report.operations.length}</strong>
        {report.notices.map(note=><p key={note}>{note}</p>)}
        {props.allowPreview && <label><input type="checkbox" checked={temporary} onChange={e=>setTemporary(e.target.checked)}/> Только до перезагрузки</label>}
        {!temporary && <p>История сохранится в этом браузере и заменит предыдущий импорт XLSX. Удалить её можно внизу страницы портфеля.</p>}
        <button className="pf-button pf-primary" disabled={busy} onClick={()=>void run(async()=>{
          await props.onImport([report],temporary);
          props.onClose();
        })}>{temporary ? 'Открыть без сохранения' : 'Импортировать отчёт'}</button>
      </>}
      {busy && <p role="status">Обрабатываем отчёт…</p>}
      {error && <p className="pf-error" role="alert">{error}</p>}
      {DevBrokerConnect && canUseBrokerEnv() && <button className="pf-button" disabled={busy} onClick={()=>setDev(true)}>Для разработки · подключить через локальный сервер</button>}
    </div>
  </Modal>;
}
