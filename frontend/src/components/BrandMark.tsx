import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/companies.api';
import './BrandMark.css';

const variants = { bars: 'С графиком', portrait: 'Профиль', analysis: 'С лупой' };
type Emblem = keyof typeof variants;
const key = ['site-branding'];

function useBranding() {
  return useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => (await api.get<{ emblem: Emblem }>('/branding', { signal })).data,
    staleTime: 60000,
  });
}

function Moose({ emblem }: { emblem: Emblem }) {
  const id = React.useId().replace(/:/g, '');
  const analysis = emblem === 'analysis';
  const portrait = emblem === 'portrait';
  return (
    <svg className="moose" viewBox={analysis ? '0 0 110 110' : '0 0 100 102'} aria-hidden="true">
      <defs>
        <linearGradient id={id} x2="0.8" y2="1">
          <stop stopColor="var(--fur)" />
          <stop offset="1" stopColor="var(--shade)" />
        </linearGradient>
        <linearGradient id={id+'bar'} x2="0.3" y2="1">
          <stop stopColor="var(--brand-bright)" />
          <stop offset="1" stopColor="var(--brand-solid)" />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        {/* Дальний рог */}
        <path d="M43 40 26 38Q18 35 16 24Q21 30 27 31Q25 27 26 22Q30 30 36 31Q38 24 32 13Q40 17 44 24Q49 20 49 10Q55 17 52 28L58 27Z"/>
        <path fill="var(--fur)" d="M35 31 44 24 49 34 39 38 26 38Z" opacity=".52"/>
        {/* Шея и профиль */}
        <path d={portrait ? 'M27 67 46 46 58 45 76 57 59 74 47 100 31 78Z' : 'M24 68 42 46 58 45 76 57 60 69 24 99 31 73Z'}/>
        <path fill="var(--shade)" d={portrait ? 'M31 78 46 57 47 100Z' : 'M31 73 42 84 24 99Z'}/>
        <path fill="var(--fur)" d={portrait ? 'M46 51 59 74 47 100Z' : 'M46 51 60 69 42 84Z'} opacity=".65"/>
        <path fill="var(--fur)" d="M46 51 58 45 76 57 60 69Z" opacity=".6"/>
        <path d="M1 72 2 65 5 61 21 52 26 46 40 40 58 45 46 51 44 58 37 65 17 71 12 76 7 76Z"/>
        <path fill="var(--fur)" d="M1 72 2 65 5 61 21 52 26 46 40 40 58 45 40 45 29 52 10 65 5 74Z"/>
        <path fill="var(--shade)" d="M6 74 17 71 12 76 7 76Z"/>
        <path fill="var(--eye)" d="M26 53 29 50 35 49 31 52ZM5 72 7 68 9 67Z"/>
        {/* Ближний рог */}
        <path d="M29 47 47 35Q59 27 64 18Q66 9 64 5Q71 10 74 20Q83 12 82 1Q90 8 90 19Q96 14 97 6Q101 13 99 23L84 37 51 40Z"/>
        <path fill="var(--fur)" d="M29 47 47 35Q59 27 64 18L67 26 74 20Q83 12 82 1Q90 8 90 19L80 26Z"/>
        <path fill="var(--shade)" opacity=".55" d="M51 40 80 26 99 23 84 37Z"/>
      </g>
      {!portrait && <g transform={analysis ? 'translate(2 10) scale(.92)' : undefined}>
        <path fill={`url(#${id}bar)`} d="M40 95h9v6h-9zM54 88h10v13H54zM69 79h10v22H69zM84 67h12v34H84z"/>
      </g>}
      {analysis && <>
        <path stroke="var(--brand-solid)" strokeWidth="4" fill="none" d="M70 45A30 30 0 0 1 92 96M94 94l13 13"/>
        <path fill="#09bf92" d="M36 94 65 70 70 74 81 63 78 60 90 58 88 70 85 67 70 81 65 77Z"/>
      </>}
    </svg>
  );
}

export function BrandMark() {
  const { data } = useBranding();
  return <Moose emblem={data?.emblem ?? 'bars'} />;
}

export function BrandWatermark() {
  return <div className="brand-watermark" aria-hidden="true"><Moose emblem="portrait" /></div>;
}

export function BrandSettings() {
  const client = useQueryClient();
  const { data, isError } = useBranding();
  const save = useMutation({
    mutationFn: async (emblem: Emblem) => (await api.put<{ emblem: Emblem }>('/admin/branding', { emblem })).data,
    onSuccess: async value => {
      await client.cancelQueries({ queryKey: key });
      client.setQueryData(key, value);
    },
  });
  return (
    <section className="admin-card">
      <h2>Эмблема сайта</h2>
      <p className="admin-note">Выбор сразу сохранится для всех посетителей. Цвет зависит от личной темы.</p>
      <div className="brand-choices">
        {(Object.keys(variants) as Emblem[]).map(emblem => (
          <button type="button" key={emblem} aria-pressed={data?.emblem === emblem}
            disabled={save.isPending || !data} onClick={() => save.mutate(emblem)}>
            <Moose emblem={emblem} />{variants[emblem]}
          </button>
        ))}
      </div>
      <span role="status">{save.isError ? 'Не удалось сохранить эмблему. Попробуйте ещё раз.' :
        isError ? 'Не удалось загрузить эмблему.' : save.isPending ? 'Сохраняем…' : save.isSuccess ? 'Сохранено' : ''}</span>
    </section>
  );
}
