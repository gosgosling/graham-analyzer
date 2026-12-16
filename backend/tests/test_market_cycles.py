import pytest
from app.services.analysis.market_cycles import Observation, cycles, sales_ratio


def row(ticker, profit, equity=100, revenue=200, sector="energy", preferred=False):
    return Observation(100, profit, equity, None, None, revenue, ticker, sector, preferred)


def test_matching_across_consecutive_years_and_loss():
    annual = {y: [row("A", 10), row("B", -5), row("P", 1, preferred=True)]
              for y in range(2023, 2026)}
    annual[2024].append(row("C", 100))
    annual[2025][0] = row("A", 25, 200)
    live = [row("A", 20), row("B", 10), row("C", 200), row("P", 1, preferred=True)]
    result = cycles(annual, live, 2025)
    assert result["profitable"] == ["A"]
    window, = result["windows"]
    assert window["count"] == 2
    assert window["live_pct"] == 15
    assert window["yield_pct"] == pytest.approx(5)
    assert window["pe"] == pytest.approx(20)
    assert window["trend"][0]["growing"] is None
    last = window["trend"][-1]
    assert (last["roe"], last["losses"], last["growing"]) == (8, 1, 1)
    assert cycles(annual, live, 2026)["windows"] == []


def test_loss_and_missing_inputs():
    rows = [row("A", -1, None, None), row("B", 0, None, sector="financial")]
    window, = cycles({y: rows for y in range(2023, 2026)}, rows, 2025)["windows"]
    assert window["pe"] is None and window["yield_pct"] < 0
    assert window["trend"][-1]["revenue"] is None
    assert window["trend"][-1]["roe"] is None
    assert sales_ratio(rows + [row("C", 10)]) == {"ps_count": 1, "ps": .5}
