import React, { useEffect, useMemo } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import { ConfigProvider, theme as antdTheme } from 'antd';
import ruRU from 'antd/locale/ru_RU';
import './App.css';
import CompaniesList from './pages/CompaniesList';
import AboutPage from './pages/AboutPage';
import HomePage from './pages/HomePage';
import CompanyDetail from './pages/CompanyDetail';
import ReportCalendar from './pages/ReportCalendar';
import MarketMultiple from './pages/MarketMultiple';
import ThresholdsPage from './pages/ThresholdsPage';
import MarketScreen from './pages/MarketScreen';
import SiteHeader from './components/SiteHeader';
import SiteFooter from './components/SiteFooter';
import AdminOnly from './components/AdminOnly';
import './pages/AdminPage.css';
import MarketOverview from './pages/MarketOverview';
import EconomyPage from './pages/EconomyPage';
import { RouteTitle } from './hooks/usePageTitle';
import Metrika from './components/Metrika';
import CompareView from './components/CompareView';
import AccountPage from './pages/AccountPage';
import { ForgotPage, LoginPage, RegisterPage, ResetPage, VerifyEmailChangePage, VerifyPage } from './pages/AuthPages';
import { ConsentPage, PrivacyPage } from './pages/LegalPages';
import { AUTH_PATHS } from './utils/passwordScore';
import { useTheme } from './contexts/ThemeContext';
import localPage from './localPage';

/**
 * Прокси Ant Design под текущую тему: переключаем алгоритм
 * (default ↔ dark) и ключевые токены, чтобы AntD-компоненты
 * (Modal, Select, DatePicker, Table, Form…) не были «островом
 * белого» в тёмной теме.
 */
function ThemedAntDConfig({ children }: { children: React.ReactNode }) {
  const { resolved, palette } = useTheme();

  const config = useMemo(() => {
    const isDark = resolved === 'dark';
    const blue = palette === 'blue';
    return {
      algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
      token: {
        // Значения дублируют токены из tokens.css: Ant Design читает свою
        // палитру из JS и до CSS-переменных не достаёт. Светлая половина
        // раньше жила на Flat UI (#3498db, #27ae60, #e67e22) и расходилась
        // с остальным интерфейсом — теперь обе половины из одной шкалы.
        colorPrimary: isDark ? '#60a5fa' : '#2563eb',
        colorInfo:    isDark ? '#60a5fa' : '#2563eb',
        colorSuccess: isDark ? '#34d399' : '#16a34a',
        colorWarning: isDark ? '#fbbf24' : '#d97706',
        colorError:   isDark ? '#f87171' : '#dc2626',
        colorBgBase:      isDark ? (blue ? '#0b1426' : '#11161d') : '#ffffff',
        colorBgContainer: isDark ? (blue ? '#111d31' : '#171c25') : '#ffffff',
        colorBgElevated:  isDark ? (blue ? '#1c2b43' : '#222937') : '#ffffff',
        colorBgLayout:    isDark ? (blue ? '#091222' : '#0e1217') : '#f6f8fb',
        colorTextBase:    isDark ? '#e6e9ef' : '#1e293b',
        colorBorder:      isDark ? 'rgba(255,255,255,0.10)' : '#e3e9ef',
        colorBorderSecondary: isDark ? 'rgba(255,255,255,0.06)' : '#eef2f6',
        borderRadius: 8,
        fontFamily:
          "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, 'Helvetica Neue', sans-serif",
      },
    };
  }, [resolved, palette]);

  return (
    <ConfigProvider locale={ruRU} theme={config}>
      {children}
    </ConfigProvider>
  );
}

/** Новая страница открывается сверху, как обычный сайт. Смена только
 *  параметров (?tab=…) прокрутку не трогает. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** Шапка и подвал — везде, кроме страниц входа: там экран пополам. */
function Chrome({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const bare = AUTH_PATHS.includes(pathname);
  return (
    <div className="App">
      {!bare && <SiteHeader />}
      {children}
      {!bare && <SiteFooter />}
    </div>
  );
}

const DumpImport = React.lazy(() => import('./pages/DumpImport'));
const SecuritiesList = React.lazy(() => import('./pages/SecuritiesList'));
const CompanyReportsMatrix = React.lazy(() => import('./pages/CompanyReportsMatrix'));
const BondsList = React.lazy(() => import('./pages/BondsList'));
const BondDetail = React.lazy(() => import('./pages/BondDetail'));
const MassParse = React.lazy(() => import('./pages/MassParse'));
const DisclosureCoverage = React.lazy(() => import('./pages/DisclosureCoverage'));
const AdminPage = React.lazy(() => import('./pages/AdminPage'));

function App() {
  return (
    <ThemedAntDConfig>
      <Router>
        <ScrollToTop />
        <RouteTitle />
        <Metrika />
        <Chrome>
          <React.Suspense fallback={<p role="status">Загружаем раздел…</p>}>
          <Routes>
            {/* Главная — что это за сайт и куда идти; справочник бумаг
                Мосбиржи — служебный и живёт на /securities. */}
            <Route path="/" element={<HomePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/securities" element={<AdminOnly><SecuritiesList /></AdminOnly>} />
            <Route path="/companies" element={<CompaniesList />} />
            <Route path="/company/:companyId" element={<CompanyDetail />} />
            <Route path="/company/:companyId/reports-matrix" element={<AdminOnly><CompanyReportsMatrix /></AdminOnly>} />
            <Route path="/bonds" element={<AdminOnly><BondsList /></AdminOnly>} />
            <Route path="/bond/:figi" element={<AdminOnly><BondDetail /></AdminOnly>} />
            <Route path="/admin/dump-import" element={<AdminOnly><DumpImport /></AdminOnly>} />
            <Route path="/mass-parse" element={<AdminOnly><MassParse /></AdminOnly>} />
            <Route path="/disclosure" element={<AdminOnly><DisclosureCoverage /></AdminOnly>} />
            <Route path="/calendar" element={<ReportCalendar />} />
            <Route path="/valuation" element={<MarketMultiple />} />
            <Route path="/thresholds" element={<ThresholdsPage />} />
            <Route path="/screen" element={<MarketScreen />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/market" element={<MarketOverview />} />
            <Route path="/economy" element={<EconomyPage />} />
            <Route path="/compare" element={<div className="cv-page"><CompareView /></div>} />
            {localPage && <Route path={localPage.path} element={<localPage.component />} />}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot" element={<ForgotPage />} />
            <Route path="/reset" element={<ResetPage />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/verify-email" element={<VerifyEmailChangePage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/consent" element={<ConsentPage />} />
          </Routes>
          </React.Suspense>
        </Chrome>
      </Router>
    </ThemedAntDConfig>
  );
}

export default App;
