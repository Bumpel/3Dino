"""Wechselkurse der Europäischen Zentralbank (ECB), um Preise in Pfund oder Dollar in Euro anzuzeigen.

Die ECB veröffentlicht werktags einmal am Tag Referenzkurse. Sie werden in der Tabelle `settings`
unter dem Schlüssel `ecb_rates` zwischengespeichert. Ein Kurs bedeutet: 1 EUR = <Kurs> Fremdwährung.

Hinweis: Shops rechnen oft mit eigenen Kursen. Umgerechnete Preise sind daher ungefähr ("≈").
"""
from __future__ import annotations

import json
import re
import sqlite3
import time

from ..db import get_setting, set_setting

ECB_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"
MAX_AGE_S = 12 * 3600


def cached_rates(db: sqlite3.Connection) -> dict[str, float]:
    raw = get_setting(db, "ecb_rates")
    rates = json.loads(raw)["rates"] if raw else {}
    rates["EUR"] = 1.0
    return rates


def parse_ecb(xml: str) -> dict[str, float]:
    return {c: float(r) for c, r in re.findall(r"currency=['\"]([A-Z]{3})['\"]\s+rate=['\"]([0-9.]+)['\"]", xml)}


def refresh(db: sqlite3.Connection, http, log=print) -> dict[str, float]:
    """Holt neue Kurse, wenn die gespeicherten älter als 12 Stunden sind. Fehler sind nicht schlimm:
    dann bleiben die alten Kurse (oder es wird eben nicht umgerechnet)."""
    raw = get_setting(db, "ecb_rates")
    if raw and time.time() - json.loads(raw).get("fetched", 0) < MAX_AGE_S:
        return cached_rates(db)
    try:
        rates = parse_ecb(http.get(ECB_URL).text)
        if rates:
            set_setting(db, "ecb_rates", json.dumps({"fetched": time.time(), "rates": rates}))
    except Exception as ex:
        log(f"Wechselkurse konnten nicht geladen werden: {ex}")
    return cached_rates(db)


def to_eur(price: float | None, cur: str | None, rates: dict[str, float]) -> float | None:
    if price is None:
        return None
    cur = (cur or "EUR").upper()
    if cur == "EUR":
        return round(price, 2)
    rate = rates.get(cur)
    return round(price / rate, 2) if rate else None
