import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider, useChartColors } from '../contexts/ThemeContext';
import userEvent from '@testing-library/user-event';
import { ThemeMenu } from './ThemeToggle';

function Header() {
  const colors = useChartColors();
  return (
    <header>
      <ThemeMenu />
      <output>{colors.refLine}</output>
    </header>
  );
}

afterEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.palette;
  delete document.documentElement.dataset.theme;
});

test('цвет опорной стоимости зависит только от светлого или тёмного режима', () => {
  render(<ThemeProvider><Header /></ThemeProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Тема оформления' }));
  for (const [mode, color] of [['Тёмная', '#fb923c'], ['Светлая', '#ea580c']]) {
    fireEvent.click(screen.getByRole('button', { name: mode }));
    for (const [palette, value] of [['Сапфир', 'blue'], ['Классика', 'gold']]) {
      fireEvent.click(screen.getByRole('button', { name: palette }));
      expect(document.documentElement.dataset.palette).toBe(value);
      expect(screen.getByRole('status')).toHaveTextContent(color);
    }
  }
});

test('Escape закрывает окно настроек и возвращает фокус на кнопку в шапке', () => {
  render(<ThemeProvider><Header /></ThemeProvider>);
  const button = screen.getByRole('button', { name: 'Тема оформления' });
  userEvent.click(button);
  userEvent.tab();
  expect(screen.getByRole('button', { name: 'Светлая' })).toHaveFocus();
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('group', { name: 'Палитра' })).not.toBeInTheDocument();
});

test('нажатие вне окна закрывает выбор темы', () => {
  render(<ThemeProvider><Header /></ThemeProvider>);
  const button = screen.getByRole('button', { name: 'Тема оформления' });
  userEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  fireEvent.pointerDown(document.body);
  expect(button).toHaveAttribute('aria-expanded', 'false');
});
