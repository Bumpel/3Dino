"""Einstellungen der Web-App.

Reihenfolge (spätere Quellen gewinnen):
  1. Standardwerte in der Klasse `Settings`
  2. `web/config.json` (Vorlage: `web/config.example.json`)
  3. Umgebungsvariablen `THREEDINO_<NAME>`, z. B. `THREEDINO_PORT=9000`

So lässt sich dieselbe App lokal (config.json) und im Docker-Container (Umgebungsvariablen) betreiben.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass, field, fields
from pathlib import Path

WEB_ROOT = Path(__file__).resolve().parent.parent      # .../3Dino/web
REPO_ROOT = WEB_ROOT.parent                             # .../3Dino
STATIC_DIR = WEB_ROOT / "static"
# three.js und die Loader liegen schon in der Desktop-App; die Web-App nutzt dieselben Dateien.
VENDOR_DIR = REPO_ROOT / "app" / "static" / "vendor"

AUTH_MODES = ("dev", "password")


@dataclass
class Settings:
    # Wo Datenbank, hochgeladene Modelle und Vorschaubilder liegen. Nie Teil des Git-Repos.
    data_dir: Path = WEB_ROOT / "data"
    host: str = "127.0.0.1"
    port: int = 8792

    # "dev": Anmelden nur durch Auswahl des Namens, ohne Passwort. Nur zum Entwickeln oder im eigenen Netz!
    # "password": nutzt deine eigene Implementierung in auth.py (siehe docs/05-benutzer-und-auth.md).
    auth_mode: str = "dev"
    session_days: int = 30
    # True, sobald die Seite über HTTPS läuft: der Browser schickt das Session-Cookie dann nur verschlüsselt.
    cookie_secure: bool = False

    max_upload_mb: int = 300          # pro Datei
    max_zip_entries: int = 500        # Dateien in einer hochgeladenen ZIP
    max_thumbnail_kb: int = 3000

    # Preisprüfung der Wunschlisten: alle N Stunden. 0 schaltet die automatische Prüfung aus.
    price_check_hours: float = 12
    price_check_delay_s: float = 1.5  # Pause zwischen zwei Anfragen, damit kein Shop überlastet wird
    price_check_timeout_s: float = 20

    # Shops, die zusätzlich zu den eingebauten Listen in prices/shops.py bekannt sein sollen
    shopify_hosts: list[str] = field(default_factory=list)
    woocommerce_hosts: list[str] = field(default_factory=list)
    skip_hosts: list[str] = field(default_factory=list)

    # page-scraper (https://github.com/Bumpel/page-scraper) für Shops mit Bot-Schutz, siehe prices/browser.py.
    # Leer = Ordner "page-scraper" neben dem 3Dino-Ordner. Auswahl-Dateien je Shop liegen in shop_config_dir.
    page_scraper_dir: str = ""
    shop_config_dir: str = "shop-configs"
    node_bin: str = "node"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "3dino-web.db"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    def check(self) -> None:
        if self.auth_mode not in AUTH_MODES:
            raise ValueError(f"auth_mode muss einer von {AUTH_MODES} sein, nicht {self.auth_mode!r}")
        d = Path(self.data_dir)
        # Relative Pfade gelten ab dem Ordner web/, egal aus welchem Ordner der Server gestartet wird.
        self.data_dir = (d if d.is_absolute() else WEB_ROOT / d).resolve()


def _convert(value: str, current):
    """Wandelt einen Text aus einer Umgebungsvariable in den Typ des Standardwerts um."""
    if isinstance(current, bool):
        return value.strip().lower() in ("1", "true", "yes", "ja", "on")
    if isinstance(current, int):
        return int(value)
    if isinstance(current, float):
        return float(value)
    if isinstance(current, list):
        return [v.strip() for v in value.split(",") if v.strip()]
    if isinstance(current, Path):
        return Path(value)
    return value


def load_settings(config_file: Path | None = None, env: dict | None = None, **overrides) -> Settings:
    s = Settings()
    env = os.environ if env is None else env
    path = config_file or Path(env.get("THREEDINO_CONFIG", WEB_ROOT / "config.json"))
    if path.is_file():
        data = json.loads(path.read_text(encoding="utf-8"))
        for f in fields(s):
            if f.name in data:
                val = data[f.name]
                setattr(s, f.name, Path(val) if f.name == "data_dir" else val)
    for f in fields(s):
        key = f"THREEDINO_{f.name.upper()}"
        if key in env:
            setattr(s, f.name, _convert(env[key], getattr(s, f.name)))
    for k, v in overrides.items():
        setattr(s, k, v)
    s.check()
    return s
