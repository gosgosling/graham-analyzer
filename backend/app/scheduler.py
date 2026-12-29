"""
Планировщик фоновых задач (APScheduler).

Задачи:
  1. Каждые 5 минут — текущие цены из T-Invest (что брокер не дал — с
     Мосбиржи). Пишутся только изменившиеся цены.
  2. Ежедневно в 19:00 МСК (UTC+3) — докачать пропущенные исторические цены
     из MOEX, ставку, ОФЗ и прочие дневные данные.
  3. При старте сервера — сразу проверить и закрыть пробелы в ценах.
  4. Раз в минуту — прогреть кэш расчётов, если данные изменились.
  5. При старте, утром и вечером — докачать закрытия индексов.
"""

import logging
from datetime import datetime, timedelta, timezone

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger

from app.database import SessionLocal

logger = logging.getLogger(__name__)

_scheduler: BackgroundScheduler | None = None

INTRADAY_PRICE_MINUTES = 5


def _daily_price_update() -> None:
    """
    Ежедневная задача:
      1. Бэкфилл — MOEX докачивает все пропущенные дни (в т.ч. если сервер
         был выключен несколько дней).
      2. Текущая цена — T-Invest обновляет сегодняшнее значение; что брокер
         не дал (или весь список, если он недоступен) — с Мосбиржи.
    """
    from app.services.market.price_history_service import backfill_all_companies
    from app.services.market.tinvest_price_service import update_all_company_prices

    logger.info("Планировщик: запуск ежедневного обновления цен")
    db = SessionLocal()
    try:
        backfill_result = backfill_all_companies(db)
        if backfill_result:
            logger.info("Бэкфилл завершён: %s", backfill_result)

        prices = update_all_company_prices(db)
        updated = sum(1 for v in prices.values() if v is not None)
        logger.info("Текущие цены обновлены: %d компаний", updated)

        # Ключевая ставка текущего года — один запрос к ЦБ. Оценка на графике
        # считается по ставке каждого дня, и без этого после очередного решения
        # ЦБ новый отрезок не появился бы до ручной загрузки.
        from app.services.market.key_rate_service import refresh_current_year

        days = refresh_current_year(db)
        logger.info("Ключевая ставка обновлена: %d дней текущего года", days)

        # Доходность 10-летних ОФЗ за сегодня — безрисковая ставка для оценки
        # на графике. Тоже один запрос.
        from app.services.market.ofz_service import refresh_today

        if refresh_today(db):
            logger.info("Кривая ОФЗ обновлена")
        # Средняя за месяц в карточке требует всех торговых дней месяца —
        # докачиваем пропуски (обычно ноль запросов).
        from app.services.market.ofz_service import load_recent

        filled = load_recent(db)
        if filled:
            logger.info("Кривая ОФЗ: докачано %d дней за месяц", filled)

        # Выпуск акций по реестру Мосбиржи — для текущей капитализации.
        from app.services.market.issue_size_service import refresh_all as refresh_issue_sizes

        logger.info("Выпуски акций обновлены: %d компаний", refresh_issue_sizes(db))

        # Газ, СПГ, удобрения, золото, алмазы — помесячно, для графика
        # сырьевых компаний.
        from app.services.market.commodity_service import refresh as refresh_commodities

        logger.info("Сырьё обновлено: %d строк", refresh_commodities(db))

        # Логотипы — свои копии вместо CDN Т-Банка; качаются только недостающие.
        from app.models.company import Company
        from app.services.companies import logo_cache

        logos = logo_cache.cache_all(db.query(Company).all(), wait=False)
        logger.info("Логотипы: в кэше %d, без логотипа %d", logos["cached"], len(logos["missing"]))

        # Дивидендные отсечки и сплиты — засечки на графике цены.
        from app.services.market.corporate_events_service import refresh_all

        logger.info("События по бумагам обновлены: %d строк", refresh_all(db))
    except Exception as e:
        logger.error("Ошибка в ежедневном обновлении цен: %s", e)
    finally:
        db.close()


def _refresh_indices() -> None:
    """Закрытия публикуются с задержкой, а локальный сервер не всегда запущен вечером."""
    from app.services.market.index_service import refresh_all

    try:
        with SessionLocal() as db:
            logger.info("Индексы обновлены: %d строк", refresh_all(db))
    except Exception:
        logger.exception("Не удалось обновить индексы")


def _daily_economy_update() -> None:
    """Обновление макрорядов не зависит от успеха загрузки цен акций."""
    from app.services.market import macro_service, oil_service

    for source in (oil_service, macro_service):
        try:
            with SessionLocal() as db:
                count = source.refresh(db)
                logger.info("Экономика, %s: обработано строк %d", source.__name__, count)
        except Exception:
            logger.exception("Экономика: сбой загрузки %s", source.__name__)


def _intraday_prices() -> None:
    """Текущие цены всех компаний: один запрос к брокеру, резерв — Мосбиржа.

    Раньше цена обновлялась раз в день в 19:00 (и при открытии карточки
    администратором), и днём сайт показывал вчерашнюю. Опрос дешёвый: один
    запрос на все бумаги, без изменений — ни одной записи в базу. Вне торгов
    цены не меняются, и задание ничего не пишет.
    """
    from app.services.market.tinvest_price_service import update_all_company_prices

    db = SessionLocal()
    try:
        update_all_company_prices(db)
    except Exception as e:
        logger.error("Обновление текущих цен не удалось: %s", e)
    finally:
        db.close()


def _startup_backfill() -> None:
    """
    Запускается при старте сервера: докачивает все пропуски в ценах.
    Запускается один раз, через 5 секунд после старта (чтобы не блокировать
    инициализацию FastAPI).
    """
    from app.services.market.price_history_service import backfill_all_companies

    logger.info("Старт сервера: проверка и бэкфилл пропущенных цен")
    db = SessionLocal()
    try:
        result = backfill_all_companies(db)
        if result:
            logger.info("Стартовый бэкфилл завершён: %s", result)
        else:
            logger.info("Стартовый бэкфилл: пробелов не обнаружено")
    except Exception as e:
        logger.error("Ошибка стартового бэкфилла: %s", e)
    finally:
        db.close()


def start_scheduler() -> None:
    """
    Инициализирует и запускает планировщик.
    Вызывается из lifespan FastAPI при старте приложения.
    """
    global _scheduler
    if _scheduler is not None:
        return

    _scheduler = BackgroundScheduler(timezone="Europe/Moscow")

    # Ежедневно в 19:00 МСК (торги на MOEX закрываются в 18:50)
    _scheduler.add_job(
        _daily_price_update,
        CronTrigger(hour=19, minute=0, timezone="Europe/Moscow"),
        id="daily_price_update",
        replace_existing=True,
    )

    _scheduler.add_job(
        _daily_economy_update,
        CronTrigger(hour=19, minute=0, timezone="Europe/Moscow"),
        id="daily_economy_update",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=3600,
    )

    # Независимо от загрузки акций: повторяем утром для поздних публикаций.
    _scheduler.add_job(
        _refresh_indices,
        CronTrigger(hour="8,19,23", minute=15, timezone="Europe/Moscow"),
        next_run_time=datetime.now(timezone.utc) + timedelta(seconds=15),
        id="refresh_indices",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=3600,
    )

    # Текущие цены — каждые 5 минут, первый раз через 10 секунд после старта.
    # Котировки MOEX ISS без подписки идут с задержкой 15 минут, так что чаще
    # опрашивать резерв бессмысленно, а брокеру хватает и этого.
    _scheduler.add_job(
        _intraday_prices,
        "interval",
        minutes=INTRADAY_PRICE_MINUTES,
        next_run_time=datetime.now(timezone.utc) + timedelta(seconds=10),
        id="intraday_prices",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    # Бэкфилл при старте — через 5 секунд после инициализации
    run_at = datetime.now(timezone.utc) + timedelta(seconds=5)
    _scheduler.add_job(
        _startup_backfill,
        "date",                          # одноразовый запуск
        run_date=run_at,
        id="startup_backfill",
        replace_existing=True,
    )

    # Еженедельный listing e-disclosure (вс 03:00 МСК)
    _scheduler.add_job(
        _weekly_disclosure_sync,
        CronTrigger(day_of_week="sun", hour=3, minute=0, timezone="Europe/Moscow"),
        id="weekly_disclosure_sync",
        replace_existing=True,
    )

    # Истёкшие сессии и ссылки — раз в час: сведения о входе не храним дольше сессии.
    _scheduler.add_job(
        _purge_auth,
        CronTrigger(minute=17, timezone="Europe/Moscow"),
        id="purge_auth",
        replace_existing=True,
    )

    # Прогрев кэша расчётов: раз в минуту сверяет версию данных и, если она
    # сменилась, пересчитывает скринер, сравнение и оценки в фоне.
    _scheduler.add_job(
        _warm_cache,
        "interval",
        seconds=60,
        next_run_time=datetime.now(timezone.utc) + timedelta(seconds=20),
        id="warm_cache",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )

    _scheduler.start()
    logger.info(
        "Планировщик запущен: цены каждые %d мин, дневное обновление — %s",
        INTRADAY_PRICE_MINUTES,
        _scheduler.get_job("daily_price_update").next_run_time,
    )


def _weekly_disclosure_sync() -> None:
    """Listing e-disclosure → disclosure_periods (без скачивания/парсинга)."""
    from app.services.disclosure.sync_service import is_sync_alive, start_sync

    if is_sync_alive():
        logger.warning("Планировщик: disclosure sync уже выполняется — пропуск")
        return
    db = SessionLocal()
    try:
        run = start_sync(db)
        logger.info("Планировщик: запущен disclosure sync #%s", run.id)
    except Exception as e:
        logger.error("Планировщик: не удалось стартовать disclosure sync: %s", e)
    finally:
        db.close()


def _warm_cache() -> None:
    from app.services.cache_warmup import warm

    warm()


def _purge_auth() -> None:
    from app.services.auth import purge_expired

    db = SessionLocal()
    try:
        sessions, tokens = purge_expired(db)
        if sessions or tokens:
            logger.info("Планировщик: удалено истёкших сессий %s, ссылок %s", sessions, tokens)
    except Exception as e:
        logger.error("Планировщик: чистка сессий не удалась: %s", e)
    finally:
        db.close()


def stop_scheduler() -> None:
    """Останавливает планировщик. Вызывается при завершении приложения."""
    global _scheduler
    if _scheduler and _scheduler.running:
        _scheduler.shutdown(wait=False)
        logger.info("Планировщик остановлен")
    _scheduler = None
