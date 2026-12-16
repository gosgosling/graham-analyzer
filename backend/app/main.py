import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from typing import Optional

from app.routers import branding_router
from app.routers import valuation_router, screen_router, companies_router, securities_router, reports_router, dividends_router, prices_router, compare_router
from app.routers import multipliers_router, market_router, bonds_router, admin_router, logos_router, dev_sync_router
from app.routers import mass_parse_router, disclosure_router, holdings_router, auth_router, pages_router, dump_import_router
from app.scheduler import start_scheduler, stop_scheduler
from app.services.mass_parse.worker import recover_orphaned_running_jobs

# Журнал приложения. Без настройки корневой логгер пропускает только WARNING,
# и в `docker compose logs` не было ни «Планировщик запущен», ни обновления
# цен, ни прогрева кэша — сервер работал молча. Uvicorn настраивает только
# свои логгеры, поэтому корневой — здесь. Планировщик APScheduler на INFO
# пишет о каждом запуске задания, а на WARNING — о каждом пропуске прогрева,
# пока идёт предыдущий (это норма: прогрев дольше минуты). Падение задания
# он пишет как ERROR — его и оставляем.
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logging.getLogger("apscheduler").setLevel(logging.ERROR)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Запускает планировщик при старте и останавливает при завершении."""
    recover_orphaned_running_jobs()
    from app.services.dump_import.worker import recover
    recover()
    start_scheduler()
    yield
    stop_scheduler()


from app.config import allowed_origins, settings  # noqa: E402

# Документация API в бою закрыта: она — карта всех эндпоинтов, включая
# служебные. Локально (DEBUG) открыта.
app = FastAPI(
    title='Graham Analyzer',
    lifespan=lifespan,
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url="/redoc" if settings.DEBUG else None,
    openapi_url="/openapi.json" if settings.DEBUG else None,
)

# Порядок важен: прослойка, добавленная последней, — внешняя. CORS снаружи
# проверки доступа, иначе отказ 401/403 уйдёт без CORS-заголовков и браузер
# покажет его как сетевую ошибку.
from app.utils.admin_guard import AdminGuardMiddleware, SecurityHeadersMiddleware  # noqa: E402
from app.utils.http_cache import ETagMiddleware  # noqa: E402
from starlette.middleware.gzip import GZipMiddleware  # noqa: E402

from app.utils.public_text import PublicTextMiddleware  # noqa: E402

# Очистка служебных пометок для гостя — внутри ETag, чтобы хэш считался по
# тому телу, которое гость и получит (см. public_text.py).
app.add_middleware(PublicTextMiddleware)
# ETag: хэш считается по несжатому телу и только для запросов, прошедших
# проверку доступа.
app.add_middleware(ETagMiddleware)
app.add_middleware(AdminGuardMiddleware)
app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Requested-With"],
)

# Сжатие — самая внешняя: цены компании 450 КБ → ~70 КБ, скринер 300 → ~40.
# За nginx/Caddy её можно выключить и сжимать там, но и вдвоём они не мешают:
# прокси уже сжатое повторно не жмёт.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)

app.include_router(auth_router.router)
app.include_router(securities_router.router)
app.include_router(companies_router.router)
app.include_router(reports_router.router)
app.include_router(dividends_router.router)
app.include_router(multipliers_router.router)
app.include_router(market_router.router)
app.include_router(bonds_router.router)
app.include_router(admin_router.router)
app.include_router(branding_router.router)
app.include_router(dev_sync_router.router)
app.include_router(dump_import_router.router)
app.include_router(mass_parse_router.router)
app.include_router(disclosure_router.router)
app.include_router(holdings_router.router)
app.include_router(valuation_router.router)
app.include_router(screen_router.router)
app.include_router(compare_router.router)
app.include_router(prices_router.router)
app.include_router(logos_router.router)
app.include_router(pages_router.router)


@app.get('/health')
def health_check():
    return {'status': 'ok'}
