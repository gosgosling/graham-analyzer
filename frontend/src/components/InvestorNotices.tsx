import React, { useState } from 'react';
import { Button, Input, Modal, Select } from 'antd';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Company, InvestorNotices } from '../types';
import { getCompanies, publishNotices } from '../services/companies.api';
import './InvestorNotices.css';

const listKey = ['notice-companies'];
function Messages({ notices }: { notices: InvestorNotices }) {
  return <>{notices.messages.map((item, index) => (
    <aside className={`investor-message investor-message--${item.kind}`} key={index}>
      <strong>{item.kind === 'warning' ? 'Предупреждение' : 'Комментарий аналитика'}</strong>
      <div>{item.text}</div>
      {item.source && <a href={item.source} rel="noopener noreferrer" target="_blank">Источник ↗</a>}
    </aside>
  ))}</>;
}

function NoticeEditor({ company, close }: { company: Company; close: () => void }) {
  const client = useQueryClient();
  const [messages, setMessages] = useState(company.investor_notices?.messages ?? []);
  const save = useMutation({
    mutationFn: (data: Pick<InvestorNotices, 'messages'>) => publishNotices(company.id!, data),
    onSuccess: (updated) => {
      client.setQueryData(['company', String(updated.id)], updated);
      client.setQueryData<Company[]>(listKey, (list) => list?.map(c => c.id === updated.id ? updated : c));
      close();
    },
  });
  const edit = (index: number, patch: Partial<InvestorNotices['messages'][number]>) =>
    setMessages(messages.map((m, i) => i === index ? { ...m, ...patch } : m));
  return (
    <Modal open title={`Сообщения для инвесторов · ${company.ticker}`} footer={null}
      onCancel={() => { if (!save.isPending) close(); }} width={620}>
      <form className="notice-form" onSubmit={(e) => {
        e.preventDefault();
        save.mutate({
          messages: messages.map(m => ({ ...m, text: m.text.trim(), source: m.source?.trim() || null })),
        });
      }}>
        <fieldset disabled={save.isPending}>
          {messages.map((m, i) => (
            <div className="notice-entry" key={i}>
              <div className="notice-actions">
                <Select aria-label="Тип сообщения" value={m.kind} onChange={kind => edit(i, { kind })}
                  options={[{ value: 'warning', label: 'Предупреждение' }, { value: 'comment', label: 'Комментарий' }]} />
                <Button type="text" danger onClick={() => setMessages(messages.filter((_, n) => n !== i))}>Удалить</Button>
              </div>
              <Input.TextArea aria-label="Текст сообщения" required maxLength={1500} rows={3}
                placeholder="Что важно знать инвесторам?" value={m.text} onChange={e => edit(i, { text: e.target.value })} />
              <Input type="url" pattern="https?://.+" maxLength={2083} aria-label="Источник" placeholder="Ссылка на источник (необязательно)"
                value={m.source ?? ''} onChange={e => edit(i, { source: e.target.value })} />
            </div>
          ))}
          <Button disabled={messages.length >= 10} onClick={() => setMessages([...messages,
            { kind: 'warning', text: '', source: null }])}>+ Добавить сообщение</Button>
        </fieldset>
        {save.isError && <p role="alert">Не удалось сохранить. Проверьте ссылку и права администратора.</p>}
        <div className="notice-actions">
          <Button onClick={close} disabled={save.isPending}>Отмена</Button>
          <Button type="primary" htmlType="submit" loading={save.isPending}
            disabled={messages.some(m => !m.text.trim())}>Сохранить и опубликовать</Button>
        </div>
      </form>
    </Modal>
  );
}

export function CompanyNotices({ company, admin }: { company: Company; admin: boolean }) {
  const [editing, setEditing] = useState(false);
  if (!admin && !company.investor_notices?.messages.length) return null;
  return <div className="investor-notices">
    {company.investor_notices && <Messages notices={company.investor_notices} />}
    {admin && <>
      <button type="button" className="notice-pencil" aria-label="Редактировать комментарии и предупреждения"
        title="Комментарии и предупреждения" onClick={() => setEditing(true)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4" />
        </svg>
      </button>
      {editing && <NoticeEditor key={company.id} company={company} close={() => setEditing(false)} />}
    </>}
  </div>;
}

export function AdminNotices() {
  const [id, setId] = useState<number>();
  const { data = [], isLoading, isError } = useQuery({ queryKey: listKey, queryFn: getCompanies });
  const selected = data.find(c => c.id === id);
  return <section className="admin-card">
    <h2>Комментарии и предупреждения</h2>
    <Select style={{ width: '100%' }} placeholder="Выберите компанию по названию или тикеру"
      showSearch={{ optionFilterProp: 'label' }} loading={isLoading} value={id} onChange={setId}
      options={data.map(c => ({ value: c.id, label: `${c.ticker} · ${c.name}${c.investor_notices?.messages.length ? ' · опубликовано' : ''}` }))} />
    {isError && <p role="alert">Не удалось загрузить список компаний.</p>}
    {selected && <>
      <CompanyNotices key={id} company={selected} admin />
      <Link to={`/company/${id}`}>Открыть карточку {selected.ticker} →</Link>
    </>}
  </section>;
}
