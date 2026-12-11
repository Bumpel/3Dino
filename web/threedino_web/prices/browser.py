"""Browser-Adapter: holt Preise mit deinem page-scraper (https://github.com/Bumpel/page-scraper).

Wofür? Manche Shops (Green Stuff World, Etsy, ...) lehnen einfache HTTP-Abfragen ab. page-scraper öffnet die
Seite in einem echten Chromium und liest aus, was dort steht. Das ist langsamer, klappt aber oft.

So richtest du einen Shop ein (ausführlich: docs/07-wunschliste-und-preise.md):
  1. page-scraper auf einer Produktseite des Shops starten:  node scraper.js https://shop.example/produkt
  2. "Zeile wählen": den Produktbereich anklicken. "Feld wählen": den Preis anklicken und das Feld
     `preis` nennen. Optional `name`, `lager` (Lagerstand-Text) und `waehrung`.
  3. "Auswahl merken" -> configs/<name>.json. Diese Datei nach web/shop-configs/<host>.json kopieren,
     z. B. web/shop-configs/greenstuffworld.com.json. Die "url" darin ist egal, es wird die URL des Wunsches benutzt.

Für jede Wunsch-URL, deren Host eine solche Datei hat, ruft 3Dino dann auf:
    node scraper.js <url> --config <datei> --out <temp>.json ...
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from .shops import NoData, Offer, _matches, _num, host_of

FIELD_NAMES = {
    "price": ("preis", "price", "betrag"),
    "name": ("name", "titel", "title", "produkt"),
    "stock": ("lager", "lagerstand", "verfuegbarkeit", "verfügbarkeit", "stock", "availability"),
    "currency": ("waehrung", "währung", "currency"),
}
OUT_WORDS = ("ausverkauft", "nicht verfügbar", "nicht lieferbar", "nicht auf lager", "vergriffen", "sold out",
             "out of stock", "unavailable", "agotado")
IN_WORDS = ("auf lager", "lieferbar", "verfügbar", "sofort", "in stock", "available", "add to cart", "in den warenkorb")
SYMBOLS = {"€": "EUR", "£": "GBP", "$": "USD", "chf": "CHF", "zł": "PLN"}


class BrowserError(Exception):
    pass


def config_dir(settings) -> Path:
    from ..config import WEB_ROOT
    d = Path(getattr(settings, "shop_config_dir", "") or WEB_ROOT / "shop-configs")
    return d if d.is_absolute() else WEB_ROOT / d


def scraper_dir(settings) -> Path | None:
    from ..config import REPO_ROOT
    raw = getattr(settings, "page_scraper_dir", "") or ""
    d = Path(raw) if raw else REPO_ROOT.parent / "page-scraper"   # Standard: neben dem 3Dino-Ordner
    return d if (d / "scraper.js").is_file() else None


def config_for(url: str, settings) -> Path | None:
    """Die Auswahl-Datei für den Host der URL, falls es eine gibt (Subdomains zählen mit)."""
    d = config_dir(settings)
    if not d.is_dir():
        return None
    files = {p.stem.lower().removeprefix("www."): p for p in d.glob("*.json")}
    hit = _matches(host_of(url), files)
    return files[hit] if hit else None


def available(settings) -> bool:
    return scraper_dir(settings) is not None and bool(shutil.which(getattr(settings, "node_bin", "node") or "node"))


def _pick(row: dict, kind: str):
    for key, val in row.items():
        if key.strip().lower() in FIELD_NAMES[kind]:
            return val if not isinstance(val, list) else " ".join(map(str, val))
    return None


def parse_row(row: dict) -> Offer:
    """Macht aus einer Zeile von page-scraper ein Angebot: Preistext -> Zahl, Symbol -> Währung, Text -> Lagerstand."""
    raw_price = _pick(row, "price")
    if raw_price in (None, ""):
        raise NoData("page-scraper hat kein Feld 'preis' geliefert")
    text = str(raw_price)
    m = re.search(r"\d[\d.,\s ]*", text)
    price = _num(m.group(0)) if m else None
    if price is None:
        raise NoData(f"Preis nicht lesbar: {text[:60]!r}")
    cur = (_pick(row, "currency") or "").strip().upper() or None
    if not cur:
        low = text.lower()
        cur = next((c for s, c in SYMBOLS.items() if s in low), None)
        cur = cur or next((c for c in ("EUR", "GBP", "USD", "CHF") if c.lower() in low), None)
    stock_txt = (_pick(row, "stock") or "").lower()
    avail = None
    if any(w in stock_txt for w in OUT_WORDS):
        avail = False
    elif any(w in stock_txt for w in IN_WORDS):
        avail = True
    name = _pick(row, "name")
    return Offer(price=price, currency=cur, available=avail, name=(str(name).strip() or None) if name else None,
                 source="browser")


def fetch(url: str, cfg: Path, settings) -> Offer:
    sdir = scraper_dir(settings)
    if not sdir:
        raise BrowserError("page-scraper nicht gefunden (Einstellung page_scraper_dir, siehe docs/07)")
    node = getattr(settings, "node_bin", "node") or "node"
    profile = Path(settings.data_dir) / "browser-profile"
    with tempfile.TemporaryDirectory(prefix="3dino-scrape-") as tmp:
        out = Path(tmp) / "ergebnis.json"
        cmd = [node, str(sdir / "scraper.js"), url, "--config", str(cfg), "--out", str(out),
               "--profile", str(profile), "--wait", "20", "--timeout", "90", "--min-rows", "1"]
        try:
            r = subprocess.run(cmd, cwd=sdir, capture_output=True, text=True, timeout=120)
        except subprocess.TimeoutExpired:
            raise BrowserError("page-scraper hat nicht rechtzeitig geantwortet")
        if r.returncode != 0:
            msg = ""
            summary = out.with_suffix(".summary.json")
            if summary.is_file():
                msg = json.loads(summary.read_text(encoding="utf-8")).get("meldung", "")
            raise BrowserError(f"page-scraper Fehler {r.returncode}: {msg or (r.stderr or r.stdout).strip()[-200:]}")
        rows = json.loads(out.read_text(encoding="utf-8"))
    if not rows:
        raise NoData("page-scraper hat nichts gefunden")
    return parse_row(rows[0])
