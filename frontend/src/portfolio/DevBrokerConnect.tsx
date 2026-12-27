import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Modal } from 'antd';
import { canUseBrokerEnv, importTransactions, loadAccounts } from './api';
import type { Account, Import } from './ledger';

export default function DevBrokerConnect({ current, onClose, onImport, allowPreview }: {
  current?: string;
  onClose: () => void;
  allowPreview?: boolean;
  onImport: (data: Import[], preview?: boolean) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const secret = useRef<string | null>('');
  const pending = useRef<AbortController | null>(null);
  const envAvailable = canUseBrokerEnv();
  const [useEnv, setUseEnv] = useState(envAvailable);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');

  useEffect(() => () => {
    pending.current?.abort();
    secret.current = '';
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      if (accounts === null) {
        const token = useEnv ? null : input.current?.value.trim() ?? '';
        if (token === '') throw new Error('Вставьте токен с доступом «Только чтение».');
        if (input.current) input.current.value = '';
        const found = await loadAccounts(token, controller.signal);
        if (!found.length) throw new Error('По этому токену нет доступных счетов.');
        secret.current = token;
        setAccounts(found);
        setSelected(found.find(item => item.id === current)?.id ?? (found.length > 1 ? 'all' : found[0].id));
      } else {
        const targets = accounts.filter(item => selected === 'all' || selected === item.id ||
          (selected === 'retry' && failedIds.includes(item.id)));
        const data: Import[] = [];
        const failures: { id: string; message: string }[] = [];
        for (const [index, account] of Array.from(targets.entries())) {
          if (controller.signal.aborted) return;
          setProgress(`Загружаем ${account.name} · ${index + 1} из ${targets.length}`);
          try {
            data.push(await importTransactions(secret.current, account.id, controller.signal));
          } catch (problem) {
            if (controller.signal.aborted) return;
            failures.push({
              id: account.id,
              message: account.name + ' · ' + account.id.slice(-4) + '. ' +
                (problem instanceof Error ? problem.message : 'Не удалось импортировать историю.'),
            });
          }
        }
        if (controller.signal.aborted) return;
        if (data.length) {
          if (preview) await onImport(data, true);
          else await onImport(data);
        }
        if (failures.length) {
          setFailedIds(failures.map(item => item.id));
          setSelected('retry');
          setError([...(data.length ? [`Сохранено счетов: ${data.length}.`] : []), ...failures.map(item => item.message)].join(' '));
          return;
        }
        secret.current = '';
        onClose();
      }
    } catch (problem) {
      if (!controller.signal.aborted) {
        setError(problem instanceof Error ? problem.message : 'Не удалось импортировать историю.');
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return <Modal open onCancel={onClose} footer={null} title="Т‑Инвестиции" width={470}>
    <form className="pf-connect" onSubmit={submit} autoComplete="off">
      {accounts === null ? useEnv ? <>
        <p>Локальный сервер получает токен и данные счёта. Портфель использует токен с правами чтения из локального <code>.env</code>. Сохранённые счета обновляются каждые 15 минут, пока портфель открыт. История остаётся в этом браузере.</p>
        <button className="pf-inline-button ca-link" type="button" disabled={busy} onClick={() => {
          setUseEnv(false);
          setError('');
        }}>Вставить токен вручную</button>
      </> : <>
        <label htmlFor="pf-token">Токен с доступом «Только чтение»</label>
        <input id="pf-token" ref={input} type="password" autoComplete="off" autoCapitalize="off"
          spellCheck={false} required maxLength={512} placeholder="Вставьте токен" disabled={busy} />
        <p>Токен передаётся локальному серверу и используется для чтения счетов и операций и удаляется после импорта. История остаётся в этом браузере.</p>
        {envAvailable && <button className="pf-inline-button ca-link" type="button" disabled={busy} onClick={() => {
          setUseEnv(true);
          setError('');
        }}>Использовать токен из .env</button>}
        <a href="https://developer.tbank.ru/invest/intro/intro/token" target="_blank" rel="noreferrer">Как создать токен ↗</a>
      </> : <>
        <label htmlFor="pf-broker-account">Какой счёт загрузить</label>
        <select id="pf-broker-account" value={selected} disabled={busy} onChange={event => setSelected(event.target.value)}>
          {failedIds.length > 0 && <option value="retry">Повторить для счетов с ошибкой ({failedIds.length})</option>}
          {accounts.length > 1 && <option value="all">Все счета ({accounts.length})</option>}
          {accounts.map(item => <option key={item.id} value={item.id}>
            {item.name} · {item.id.slice(-4)}{item.closed ? ' · закрыт' : ''}
          </option>)}
        </select>
        {allowPreview && <label><input type="checkbox" checked={preview} disabled={busy}
          onChange={event => setPreview(event.target.checked)} /> Только до перезагрузки страницы</label>}
        {!preview && <p>Загрузим историю счёта и сверим остатки с брокером. Повторный импорт заменит предыдущую копию этого счёта.</p>}
      </>}
      {error && <p className="pf-error" role="alert">{error}</p>}
      <div className="pf-dialog-actions">
        {accounts && <button className="pf-button" type="button" disabled={busy} onClick={() => {
          secret.current = '';
          setAccounts(null);
          setFailedIds([]);
          setError('');
        }}>Сменить токен</button>}
        <button className="pf-button pf-primary" disabled={busy}>
          {busy ? accounts ? progress || 'Загружаем историю…' : 'Проверяем токен…' : accounts ? 'Импортировать' : 'Показать счета'}
        </button>
      </div>
    </form>
  </Modal>;
}
