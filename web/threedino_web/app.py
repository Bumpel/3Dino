"""Baut die FastAPI-App zusammen: Einstellungen, Datenbank, Routen, statische Dateien, Fehlerbehandlung.

Start:  python -m threedino_web serve      (siehe docs/02-installation-und-start.md)
"""
from __future__ import annotations

import base64
import hashlib
import re
import urllib.parse
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .api import ROUTERS
from .auth import NotImplementedYet
from .config import REPO_ROOT, STATIC_DIR, VENDOR_DIR, Settings, load_settings
from .db import init_db
from .models3d import ModelError
from .prices.checker import Busy
from .scheduler import PriceScheduler
from .storage import StorageError
from .users import UserError
from .wishlist import WishError

UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
INLINE_SCRIPT = re.compile(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", re.S)


def create_app(settings: Settings | None = None, start_scheduler: bool = True) -> FastAPI:
    settings = settings or load_settings()
    init_db(settings.db_path)
    settings.models_dir.mkdir(parents=True, exist_ok=True)
    scheduler = PriceScheduler(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if start_scheduler:
            scheduler.start()
        if settings.auth_mode == "dev":
            print("ACHTUNG: auth_mode = dev. Anmelden geht ohne Passwort. Die Seite nicht offen ins Internet stellen!")
        yield
        scheduler.stop()

    app = FastAPI(title="3Dino Web", version=__version__, lifespan=lifespan,
                  docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.state.scheduler = scheduler if start_scheduler else None

    # ── Fehler aus der Fachlogik in passende HTTP-Antworten übersetzen ─────────────────────────
    def handler(code: int):
        async def h(request: Request, exc: Exception):
            return JSONResponse({"detail": str(exc)}, status_code=code)
        return h

    for exc, code in ((UserError, 400), (ModelError, 400), (WishError, 400), (StorageError, 400),
                      (PermissionError, 403), (Busy, 409), (NotImplementedYet, 501)):
        app.add_exception_handler(exc, handler(code))

    # ── Schutz: Anfragen, die etwas ändern, nur von der eigenen Seite (gegen CSRF) ───────────────
    @app.middleware("http")
    async def security(request: Request, call_next):
        if request.method in UNSAFE:
            origin = request.headers.get("origin")
            if origin and urllib.parse.urlparse(origin).netloc != request.headers.get("host"):
                return JSONResponse({"detail": "Anfrage von fremder Seite abgelehnt."}, status_code=403)
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "same-origin")
        if not request.url.path.startswith("/api/docs"):
            response.headers.setdefault("X-Frame-Options", "DENY")
        return response

    for r in ROUTERS:
        app.include_router(r)

    # ── Oberfläche ────────────────────────────────────────────────────────────────────────────
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
    app.mount("/vendor", StaticFiles(directory=VENDOR_DIR), name="vendor")

    @app.get("/logo.svg", include_in_schema=False)
    def logo():
        return FileResponse(REPO_ROOT / "app" / "static" / "logo.svg", media_type="image/svg+xml")

    @app.get("/", include_in_schema=False)
    def index():
        page = (STATIC_DIR / "index.html").read_text(encoding="utf-8")
        # Content-Security-Policy: nur eigene Skripte. Das eingebettete Importmap-Skript wird über seinen Hash erlaubt.
        hashes = " ".join("'sha256-" + base64.b64encode(hashlib.sha256(s.encode()).digest()).decode() + "'"
                          for s in INLINE_SCRIPT.findall(page))
        csp = (f"default-src 'self'; script-src 'self' {hashes}; style-src 'self' 'unsafe-inline'; "
               "img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")
        return HTMLResponse(page, headers={"Content-Security-Policy": csp, "Cache-Control": "no-cache"})

    return app
