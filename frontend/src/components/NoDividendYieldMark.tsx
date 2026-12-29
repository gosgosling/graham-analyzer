import React from 'react';
import './NoDividendYieldMark.css';

export default function NoDividendYieldMark({ reason, inline = false }: { reason?: string; inline?: boolean }) {
  const mark = (
    <span className={`mult-div-none mult-div-none--wrap mult-cell-tip${inline ? ' mult-div-none--inline' : ''}`}
      title={reason ?? 'Дивиденды по обыкновенным акциям за период не выплачивались или не указаны в отчётах'}
      aria-label={reason ?? 'Дивиденды не выплачивались'}>
      <span className="mult-div-none-box" aria-hidden>×</span>
      <span className="mult-div-none-word" aria-hidden>нет</span>
    </span>
  );
  return inline ? mark : <span className="mult-cell-center">{mark}</span>;
}
