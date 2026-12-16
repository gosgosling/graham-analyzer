"""Сравнение сегодняшних цен с результатами одного состава компаний."""
from typing import NamedTuple


class Observation(NamedTuple):
    cap: float | None
    profit: float | None
    equity: float | None
    pe: float | None
    dy: float | None
    revenue: float | None
    ticker: str
    sector: str | None
    preferred: bool


def sales_ratio(rows):
    sample = [r for r in rows if not r.preferred and r.sector != "financial"
              and (r.cap or 0) > 0 and (r.revenue or 0) > 0]
    return {
        "ps_count": len(sample),
        "ps": round(float(sum(r.cap for r in sample) / sum(r.revenue for r in sample)), 3)
        if sample else None,
    }


def cycles(history, current, end):
    annual = {year: {r.ticker: r for r in rows if r.profit is not None}
              for year, rows in history.items()}
    live = {r.ticker: r for r in current if not r.preferred
            and (r.cap or 0) > 0 and r.profit is not None}
    windows = []
    for length in (3, 5, 7):
        years = range(end - length + 1, end + 1)
        names = sorted(t for t in live if all(t in annual.get(y, {}) for y in years))
        if not names:
            continue
        cap = float(sum(live[t].cap for t in names))
        # Для каждого дополнительного показателя сохраняем один состав по всем годам.
        sales = [t for t in names if live[t].sector != "financial"
                 and all(annual[y][t].revenue is not None for y in years)]
        equity = [t for t in names if all(annual[y][t].equity is not None for y in years)]
        trend = []
        for y in years:
            rows = annual[y]
            profit = float(sum(rows[t].profit for t in names))
            book = float(sum(rows[t].equity for t in equity))
            prev = annual.get(y - 1, {})
            avg = (book + float(sum(prev[t].equity for t in equity))) / 2 if (
                equity and all(t in prev and prev[t].equity is not None for t in equity)) else None
            trend.append({
                "year": y, "profit": profit / 1e6,
                "equity": book / 1e6 if equity else None,
                "revenue": float(sum(rows[t].revenue for t in sales)) / 1e6 if sales else None,
                "roe": float(sum(rows[t].profit for t in equity)) / avg * 100 if avg and avg > 0 else None,
                "losses": sum(rows[t].profit < 0 for t in names),
                "growing": sum(rows[t].profit > prev[t].profit for t in names)
                if all(t in prev for t in names) else None,
            })
        mean = sum(r["profit"] for r in trend) * 1e6 / length
        windows.append({
            "length": length, "count": len(names), "sales_count": len(sales),
            "equity_count": len(equity), "trend": trend,
            "pe": cap / mean if mean > 0 else None,
            "yield_pct": mean / cap * 100,
            "live_pct": float(sum(live[t].profit for t in names)) / cap * 100,
        })
    return {
        "windows": windows,
        "sectors": {r.ticker: r.sector for r in current},
        "profitable": [t for t, r in live.items() if r.profit > 0 and (r.equity or 0) > 0
                       and all(t in annual.get(y, {}) and annual[y][t].profit > 0
                               for y in range(end - 2, end + 1))],
    }
