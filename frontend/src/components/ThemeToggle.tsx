import React from 'react';
import { useTheme, ThemeMode } from '../contexts/ThemeContext';
import './ThemeToggle.css';

const modes: { key: ThemeMode; label: string; icon: string }[] = [
  { key: 'light', label: 'Светлая', icon: '☀' },
  { key: 'auto', label: 'Авто', icon: '⊙' },
  { key: 'dark', label: 'Тёмная', icon: '☾' },
];

export default function ThemeToggle() {
  const { mode, setMode, palette, setPalette } = useTheme();
  return (
    <div className="theme-settings">
      <div role="group" aria-label="Режим">
        {modes.map(({ key, label }) => (
          <button key={key} type="button" aria-pressed={mode === key}
            title={key === 'auto' ? 'По настройкам системы' : undefined}
            onClick={() => setMode(key)}>{label}</button>
        ))}
      </div>
      <div role="group" aria-label="Палитра">
        <button type="button" aria-pressed={palette === 'gold'} onClick={() => setPalette('gold')}>Классика</button>
        <button type="button" aria-pressed={palette === 'blue'} onClick={() => setPalette('blue')}>Сапфир</button>
      </div>
    </div>
  );
}

export function ThemeMenu() {
  const { mode } = useTheme();
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const id = React.useId();

  React.useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="theme-picker" ref={root}>
      <button ref={trigger} type="button" className="theme-toggle-compact"
        aria-label="Тема оформления" title="Тема оформления" aria-expanded={open}
        aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        {modes.find(item => item.key === mode)?.icon}
      </button>
      {open && (
        <div className="theme-popover" id={id}>
          <ThemeToggle />
        </div>
      )}
    </div>
  );
}
