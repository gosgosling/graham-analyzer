"""Публичная отметка DIV за LTM без изменения отчётных показателей."""


def ltm_dividend(company, calculated=None):
    notices = getattr(company, "investor_notices", None) or {}
    cell = notices.get("dividend_cells", {}).get("ltm")
    if cell:
        return {"dividend_yield": cell["percent"], "dividend_note": cell["note"]}
    # Первая версия редактора хранила только текст о паузе.
    if notices.get("dividend_pause"):
        return {"dividend_yield": None, "dividend_note": notices["dividend_pause"]}
    return {"dividend_yield": calculated, "dividend_note": None}
