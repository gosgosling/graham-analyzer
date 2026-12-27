import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import localPage from '../localPage';

/**
 * Заголовок вкладки браузера.
 *
 * Сервер дописывает заголовок в HTML под адрес (backend pages_router) — но
 * только при первой загрузке. Дальше переходы идут внутри приложения, и без
 * этого у всех вкладок, в истории и в закладках оставалось бы название той
 * страницы, с которой человек зашёл. Названия разделов — те же, что на
 * сервере, чтобы вкладка не меняла имя после загрузки скрипта.
 */

const SITE = 'Graham Analyzer';

const SECTIONS: Record<string, string> = {
  '/': 'Анализ и оценка российских акций по методу Грэма',
  '/about': 'О проекте и методологии',
  '/companies': 'Российские акции: оценка по отчётам МСФО',
  '/screen': 'Скринер акций по Грэму',
  '/market': 'Рынок акций РФ: P/E и доходность против ОФЗ',
  '/economy': 'Экономика России: бюджет, долг, инфляция',
  '/calendar': 'Календарь отчётности МСФО российских компаний',
  '/valuation': 'Как оценить стоимость акции по методу Грэма',
  '/thresholds': 'Отраслевые пороги скринера',
  '/compare': 'Сравнение российских акций по мультипликаторам и дивидендам',
  '/login': 'Вход',
  '/register': 'Регистрация',
  '/account': 'Кабинет',
  '/admin': 'Админ',
  '/admin/dump-import': 'Импорт из дампа',
  '/privacy': 'Политика конфиденциальности',
  '/consent': 'Согласие на обработку данных',
};

export function setPageTitle(title: string | null | undefined) {
  document.title = title === SECTIONS['/'] ? `${SITE} — ${title}` : title ? `${title} — ${SITE}` : SITE;
}

/** Своя страница задаёт заголовок сама: карточка компании — по её названию. */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    if (title) setPageTitle(title);
  }, [title]);
}

/** Заголовки разделов по адресу; карточку компании пропускает — у неё свой. */
export function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname.startsWith('/company/')) return;
    const section = pathname.replace(/\/+$/, '') || '/';
    setPageTitle(section === localPage?.path ? localPage.label : SECTIONS[section]);
  }, [pathname]);
  return null;
}
