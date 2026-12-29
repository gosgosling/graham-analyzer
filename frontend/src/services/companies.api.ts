import axios from 'axios';
import {
    Security,
    Company,
    InvestorNotices,
    DividendCell,
    CompaniesSyncStatus,
    CompaniesSyncResponse,
    SectorProfileOption,
} from '../types';

// Адрес API задаётся при сборке. Локально — отдельный порт uvicorn; на
// сервере — тот же домен, путь /api (его проксирует Caddy), поэтому cookie
// входа и CORS там не нужны: страница и API — один сайт.
import { API_BASE_URL } from './apiBase';
export { API_BASE_URL };

const api = axios.create({
    baseURL: API_BASE_URL,
    // Сессия администратора — в cookie HttpOnly: скрипт страницы её не видит,
    // браузер шлёт сам. Для этого запросы идут с учётными данными.
    withCredentials: true,
    // Защита от CSRF: сервер принимает запись только с этим заголовком.
    // Форма с чужого сайта его поставить не может.
    headers: { 'X-Requested-With': 'graham-analyzer' },
});

// Сессия кончилась посреди работы — сервер ответил 401. Сообщаем странице,
// чтобы она перестала показывать инструменты администратора.
api.interceptors.response.use(undefined, (error) => {
    if (error?.response?.status === 401) window.dispatchEvent(new Event('ga-auth-expired'));
    return Promise.reject(error);
});

export { api };

export const getSecurities = async (): Promise<Security[]> => {
    try {
        const response = await api.get<Security[]>('/securities/');
        return response.data;
    } catch (error) {
        console.error('Error fetching securities:', error);
        throw error;
    }
};

export const getCompanies = async (): Promise<Company[]> => {
    try {
        const response = await api.get<Company[]>('/companies/');
        return response.data;
    } catch (error) {
        console.error('Error fetching companies:', error);
        throw error;
    }
};

/** Строка таблицы «Компании»: рыночные и отчётные показатели. Деньги — млн ₽. */
export interface CompanyTableRow {
    id: number;
    ticker: string;
    name: string;
    logo_url: string | null;
    sector: string | null;
    /** Отчётность сверена — те же компании, что в скринере и обзоре рынка. */
    verified: boolean;
    has_reports: boolean;
    price: number | null;
    /** Изменение к вчерашнему закрытию, доля. */
    change: number | null;
    market_cap: number | null;
    revenue: number | null;
    net_income: number | null;
    assets: number | null;
    equity: number | null;
    net_debt: number | null;
    pe: number | null;
    pb: number | null;
    dividend_yield: number | null;
    dividend_note?: string | null;
    roe: number | null;
}

export interface CompanyTableOut {
    asof: string;
    rows: CompanyTableRow[];
}

export const getCompanyTable = async (): Promise<CompanyTableOut> =>
    (await api.get<CompanyTableOut>('/companies/table')).data;

export const getCompanyById = async (companyId: number): Promise<Company> => {
    try {
        const response = await api.get<Company>(`/companies/${companyId}`);
        return response.data;
    } catch (error) {
        console.error(`Error fetching company ${companyId}:`, error);
        throw error;
    }
};

export const getCompaniesSyncStatus = async (): Promise<CompaniesSyncStatus> => {
    const response = await api.get<CompaniesSyncStatus>('/companies/sync/status');
    return response.data;
};

export const syncCompaniesFromTinkoff = async (): Promise<CompaniesSyncResponse> => {
    const response = await api.post<CompaniesSyncResponse>('/companies/sync');
    return response.data;
};

/**
 * Переключить флажок «инструмент — привилегированные акции» вручную в
 * карточке компании. Имеет приоритет над авто-детектом при последующей
 * синхронизации из T-Invest API.
 */
export const updateCompanyPreferredShare = async (
    companyId: number,
    isPreferredShare: boolean,
): Promise<Company> => {
    const response = await api.patch<Company>(
        `/companies/${companyId}/preferred-share`,
        { is_preferred_share: isPreferredShare },
    );
    return response.data;
};

/** Список отраслевых профилей порогов для выбора в карточке компании. */
export const getSectorProfiles = async (): Promise<SectorProfileOption[]> => {
    const response = await api.get<SectorProfileOption[]>('/companies/sector-profiles');
    return response.data;
};

/**
 * Закрепить за компанией профиль порогов. null возвращает автоопределение
 * по сектору; выбор переживает синхронизацию с T-Invest.
 */
export const updateCompanySectorProfile = async (
    companyId: number,
    profileKey: string | null,
): Promise<Company> => {
    const response = await api.patch<Company>(
        `/companies/${companyId}/sector-profile`,
        { sector_profile_key: profileKey },
    );
    return response.data;
};

/**
 * Метод анализа компании: industrial | lender | insurance | holding | hybrid.
 *
 * Не выводится из сектора: в `financial` у T-Invest лежат и банки, и
 * страховщики, и биржи, и холдинги. Смена типа пересчитывает набор полей
 * у всех отчётов компании.
 */
export const updateCompanyType = async (
    companyId: number,
    companyType: string,
): Promise<Company> => {
    const response = await api.patch<Company>(
        `/companies/${companyId}/company-type`,
        { company_type: companyType },
    );
    return response.data;
};

/** Ручное описание деятельности компании (имеет приоритет над LLM). */
export const updateCompanyDescription = async (
    companyId: number,
    businessDescription: string | null,
): Promise<Company> => {
    const response = await api.patch<Company>(
        `/companies/${companyId}/description`,
        { business_description: businessDescription },
    );
    return response.data;
};

export async function publishNotices(id: number, notices: Pick<InvestorNotices, 'messages'>): Promise<Company> {
    return (await api.put<Company>(`/companies/${id}/investor-notices`, notices)).data;
}

export async function publishDividendCell(id: number, period: string, cell: DividendCell | null): Promise<Company> {
    return (await api.put<Company>(`/companies/${id}/dividend-cells/${period}`, { cell })).data;
}
