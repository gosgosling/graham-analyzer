import { sectorRu } from '../utils/sectors';
import type { Instrument } from './ledger';

const moneyFunds: Record<string, 'TMON' | 'LQDT'> = {
  TMON: 'TMON', 'TMON@': 'TMON', TCS70A106DL2: 'TMON', RU000A106DL2: 'TMON', RU000A106DL2_SPB: 'TMON',
  LQDT: 'LQDT', RU000A1014L8: 'LQDT',
};

export const moneyFund = (ticker: string) => moneyFunds[ticker];
export const isGovernmentBond = (ticker: string) => /^SU\d{5}RMFS[0-9A-Z]$/.test(ticker);

const kindNames: Record<string, string> = {
  share: 'Акции', bond: 'Облигации', etf: 'Биржевые фонды', fund: 'Фонды',
  currency: 'Деньги и валюта', futures: 'Фьючерсы', future: 'Фьючерсы', option: 'Опционы',
};

export function securityName(ticker: string, instrument?: Instrument) {
  const fund = moneyFund(ticker);
  if (fund) return fund === 'TMON' ? 'Т-Капитал Денежный рынок' : 'ВИМ – Ликвидность';
  if (isGovernmentBond(ticker)) return `ОФЗ ${ticker.slice(2, 7)}`;
  return instrument?.name || ticker;
}

export function allocationLabel(dimension: string, ticker: string, instrument?: Instrument): string {
  const fund = moneyFund(ticker);
  const government = isGovernmentBond(ticker);
  const local = !!fund || government;
  const kind = government ? 'bond' : fund ? 'etf' : instrument?.kind;
  switch (dimension) {
    case 'ticker': {
      const name = securityName(ticker, instrument);
      return name === ticker ? ticker : `${name} · ${fund ?? ticker}`;
    }
    case 'sector': return fund ? 'Денежный рынок' : government ? 'Государственные облигации' :
      sectorRu(instrument?.sector) || (kind === 'etf' || kind === 'fund' ? 'Прочие биржевые фонды' :
        kind === 'bond' ? 'Прочие облигации' : 'Бумаги без отрасли');
    case 'issuer': return government ? 'Минфин России' : fund === 'TMON' ? 'Т-Капитал' :
      fund === 'LQDT' ? 'ВИМ Инвестиции' : instrument?.issuer || securityName(ticker, instrument);
    case 'currency': return local ? 'RUB' : instrument?.currency?.toUpperCase() || 'Валюта не указана';
    case 'country': return local ? 'Россия' : instrument?.country || 'Страна не указана';
    default: return kind && kindNames[kind] ? kindNames[kind] : 'Прочие инструменты';
  }
}
