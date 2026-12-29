import React, { useState } from 'react';
import { Button, Input, Modal, Radio } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Company, DividendCell } from '../types';
import { publishDividendCell } from '../services/companies.api';

export function dividendCells(company: Company): Record<string, DividendCell> {
  const notices = company.investor_notices;
  return notices?.dividend_pause
    ? { ltm: { percent: null, note: notices.dividend_pause }, ...notices.dividend_cells }
    : notices?.dividend_cells ?? {};
}

export default function DividendCellEditor({ company, period, close }: {
  company: Company; period: string; close: () => void;
}) {
  const client = useQueryClient();
  const cell = dividendCells(company)[period];
  const [mode, setMode] = useState(!cell ? 'auto' : cell.percent === null ? 'none' : 'percent');
  const [note, setNote] = useState(cell?.note ?? '');
  const [value, setValue] = useState(String(cell?.percent ?? '').replace('.', ','));
  const percent = Number(value.replace(',', '.'));
  const valid = mode === 'auto' || (note.trim() && (mode === 'none' ||
    (/^\d+([.,]\d+)?$/.test(value) && Number.isFinite(percent))));
  const save = useMutation({
    mutationFn: () => publishDividendCell(company.id!, period, mode === 'auto' ? null : {
      note: note.trim(), percent: mode === 'none' ? null : percent,
    }),
    onSuccess: updated => {
      client.setQueryData(['company', String(updated.id)], updated);
      for (const key of ['companies-table', 'compare', 'notice-companies']) {
        void client.invalidateQueries({ queryKey: [key] });
      }
      close();
    },
  });
  return (
    <Modal open width={480} title={`Дивидендная доходность · ${company.ticker} · ${period.toUpperCase()}`}
      onCancel={() => { if (!save.isPending) close(); }} footer={null}>
      <form className="notice-form" onSubmit={e => { e.preventDefault(); if (valid) save.mutate(); }}>
        <div className="notice-entry">
          <Radio.Group value={mode} onChange={e => setMode(e.target.value)} disabled={save.isPending}>
            <Radio value="auto">По расчёту</Radio>
            <Radio value="none">Нет выплат ×</Radio>
            <Radio value="percent">Указать %</Radio>
          </Radio.Group>
          {mode === 'percent' && <Input inputMode="decimal" aria-label="Доходность в процентах"
            suffix="%" value={value} onChange={e => setValue(e.target.value)} />}
          {mode !== 'auto' && <Input.TextArea aria-label="Комментарий к дивидендам" rows={3}
            placeholder="Пояснение для инвесторов при наведении" required maxLength={500}
            value={note} onChange={e => setNote(e.target.value)} />}
          <small>Изменится отображение в карточке, сравнении и списке компаний. Данные отчётов и расчёт стоимости сохранятся.</small>
          {save.isError && <p role="alert">Не удалось сохранить изменение. Проверьте права администратора.</p>}
        </div>
        <div className="notice-actions">
          <Button onClick={close} disabled={save.isPending}>Отмена</Button>
          <Button type="primary" htmlType="submit" disabled={!valid} loading={save.isPending}>Сохранить</Button>
        </div>
      </form>
    </Modal>
  );
}
