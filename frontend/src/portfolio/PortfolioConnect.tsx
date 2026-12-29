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
  return <Modal open onCancel={busy ? undefined : props.onClose} closable={!busy} footer={null} className="pf-import" title="Подключить портфель" width={500} centered>
    <div className="pf-connect">
      <div className="pf-report-intro">
        <strong>Брокерский отчёт Т‑Инвестиций</strong>
        <p>Выберите один отчёт за весь период с открытия обычного счёта.</p>
      </div>
      <label className="pf-file-choice">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/>
        </svg>
        {report ? 'Выбрать другой отчёт' : 'Выбрать файл'}
        <small>XLSX · до 10 МБ</small>
        <input aria-label="Брокерский отчёт Т‑Инвестиций" type="file" accept=".xlsx" disabled={busy} onChange={event=>{
          const file=event.target.files?.[0];
          event.target.value='';
          setReport(undefined);
          if (file) void run(async()=>setReport(await readReport(file)));
        }}/>
      </label>
      {!report && <p>Поддерживаются рублёвые акции и фонды. Отчёты с облигациями, валютой, переводами бумаг или срочными сделками не подходят.</p>}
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
      <p className="pf-privacy">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3M12 14v3"/>
        </svg>
        Файл обрабатывается в браузере. Отчёт и сделки остаются на вашем устройстве.
      </p>
      {DevBrokerConnect && canUseBrokerEnv() && <button className="pf-button" disabled={busy} onClick={()=>setDev(true)}>Для разработки · подключить через локальный сервер</button>}
    </div>
  </Modal>;
}
