"""Die eigentliche Preisprüfung: alle (oder ausgewählte) Wünsche durchgehen, Preise holen, speichern.

* Gleiche URLs auf mehreren Wunschlisten werden nur einmal abgefragt.
* Zwischen zwei Anfragen wird `price_check_delay_s` Sekunden gewartet.
* Es läuft immer nur eine Prüfung gleichzeitig (`_lock`). Ein zweiter Start bekommt `Busy`.
* Jeder Lauf landet in der Tabelle `price_runs` mit einem Protokoll.

Aufrufe: automatisch durch scheduler.py, per Knopf in der Web-Oberfläche oder per Kommandozeile:
    python -m threedino_web prices check
"""
from __future__ import annotations

import threading
import time
from collections import defaultdict
from pathlib import Path

from .. import wishlist
from ..db import connect, now
from . import currency, shops
from .http import Blocked, Http

_lock = threading.Lock()
STATUS = {"running": False, "run_id": None, "done": 0, "total": 0, "trigger": None, "started_at": None}


class Busy(Exception):
    """Es läuft schon eine Preisprüfung."""


def _apply(db, item: dict, offer: shops.Offer) -> tuple[bool, str]:
    """Schreibt das Ergebnis in einen Wunsch. Gibt zurück, ob sich etwas geändert hat, und eine Logzeile."""
    changes = []
    sets: dict = {"checked_at": now(), "check_status": "ok", "check_message": f"geprüft ({offer.source})"}
    stock = item["stock"]
    if offer.available is not None:
        stock = "in" if offer.available else "out"
        if stock != item["stock"]:
            changes.append("lieferbar" if offer.available else "ausverkauft")
        sets["stock"] = stock
        sets["availability"] = "Lieferbar" if offer.available else "Ausverkauft"
    price, cur = item["price"], item["currency"]
    if offer.price is not None:
        new_cur = (offer.currency or item["currency"] or "EUR").upper()
        if new_cur == item["currency"] and item["price"] is not None and abs(offer.price - item["price"]) > 0.009:
            sets["previous_price"] = item["price"]
            sets["price_changed_at"] = now()
            changes.append(f"Preis {item['price']:.2f} → {offer.price:.2f} {new_cur}")
        elif new_cur != item["currency"] or item["price"] is None:
            # erste Prüfung oder der Shop rechnet in einer anderen Währung als gespeichert: kein "billiger"-Hinweis
            sets["previous_price"] = None
            sets["price_changed_at"] = None
            changes.append(f"Preis jetzt {offer.price:.2f} {new_cur}")
        price, cur = round(offer.price, 2), new_cur
        sets["price"], sets["currency"] = price, cur
        sets["compare_price"] = round(offer.compare, 2) if offer.compare and offer.compare > offer.price else None
    db.execute(f"UPDATE wishlist_items SET {', '.join(f'{k}=?' for k in sets)} WHERE id=?", [*sets.values(), item["id"]])
    if price is not None:
        wishlist.add_history(db, item["id"], price, cur, stock)
    text = f"{item['name']}: " + (", ".join(changes) if changes else "unverändert")
    return bool(changes), text


def _mark(db, item: dict, status: str, message: str) -> None:
    db.execute("UPDATE wishlist_items SET checked_at=?, check_status=?, check_message=? WHERE id=?",
               (now(), status, message[:300], item["id"]))


def run_check(db_path: Path, settings, trigger: str = "manual", started_by: int | None = None,
              user_id: int | None = None, item_ids: list[int] | None = None, http: Http | None = None,
              sleep=time.sleep) -> dict:
    """Prüft die Preise. Ohne Filter alle offenen Wünsche aller Benutzer; mit `user_id` nur die Liste eines
    Benutzers, mit `item_ids` nur bestimmte Einträge. Gibt die Zusammenfassung des Laufs zurück."""
    if not _lock.acquire(blocking=False):
        raise Busy("Es läuft schon eine Preisprüfung. Bitte kurz warten.")
    db = connect(db_path)
    log: list[str] = []
    try:
        http = http or Http(settings.price_check_timeout_s)
        cur = db.execute("INSERT INTO price_runs(started_at, trigger, started_by) VALUES(?,?,?)",
                         (now(), trigger, started_by))
        run_id = cur.lastrowid
        db.commit()
        where, args = ["bought=0", "category!='links'", "url IS NOT NULL", "url!=''"], []
        if user_id is not None:
            where.append("user_id=?")
            args.append(user_id)
        if item_ids:
            where.append(f"id IN ({','.join('?' * len(item_ids))})")
            args += [int(i) for i in item_ids]
        items = [dict(r) for r in db.execute(f"SELECT * FROM wishlist_items WHERE {' AND '.join(where)}", args)]
        by_url: dict[str, list[dict]] = defaultdict(list)
        for it in items:
            by_url[it["url"].strip()].append(it)
        STATUS.update(running=True, run_id=run_id, done=0, total=len(by_url), trigger=trigger, started_at=now())
        currency.refresh(db, http, log.append)

        counts = {"checked": 0, "changed": 0, "skipped": 0, "errors": 0}
        shop_currency: dict = {}
        asked = False
        for url, group in by_url.items():
            try:
                if shops.pick_adapter(url, settings) == "skip":
                    raise shops.Skipped(shops.skip_reason(url, settings))
                if asked:
                    sleep(settings.price_check_delay_s)
                asked = True
                try:
                    offer = shops.fetch_offer(url, http, settings, shop_currency)
                except shops.NoData:
                    raise
                except Blocked:
                    raise
                except Exception:      # Netzwerk wackelt oder Shop liefert kurz HTML statt JSON: ein zweiter Versuch
                    sleep(max(3.0, settings.price_check_delay_s * 2))
                    offer = shops.fetch_offer(url, http, settings, shop_currency)
                for it in group:
                    changed, line = _apply(db, it, offer)
                    counts["checked"] += 1
                    counts["changed"] += changed
                    log.append(("* " if changed else "  ") + line)
            except shops.Skipped as ex:
                for it in group:
                    _mark(db, it, "skipped", f"übersprungen: {ex}")
                counts["skipped"] += len(group)
                log.append(f"  übersprungen: {group[0]['name']} ({shops.host_of(url)}: {ex})")
            except Exception as ex:
                msg = str(ex) or type(ex).__name__
                for it in group:
                    _mark(db, it, "error", msg)
                counts["errors"] += len(group)
                log.append(f"! FEHLER {group[0]['name']} ({shops.host_of(url)}): {msg}")
            db.commit()
            STATUS["done"] += 1
        db.execute("UPDATE price_runs SET finished_at=?, checked=?, changed=?, skipped=?, errors=?, log=? WHERE id=?",
                   (now(), counts["checked"], counts["changed"], counts["skipped"], counts["errors"],
                    "\n".join(log)[-60000:], run_id))
        db.commit()
        return {"id": run_id, **counts, "log": log}
    finally:
        STATUS.update(running=False)
        db.close()
        _lock.release()


def start_in_background(db_path: Path, settings, **kwargs) -> None:
    """Startet `run_check` in einem eigenen Thread, damit die Web-Anfrage sofort antworten kann."""
    if _lock.locked():
        raise Busy("Es läuft schon eine Preisprüfung. Bitte kurz warten.")

    def work():
        try:
            run_check(db_path, settings, **kwargs)
        except Busy:
            pass
        except Exception as ex:  # ein Fehler darf den Server nicht stören
            print("Preisprüfung fehlgeschlagen:", ex)

    threading.Thread(target=work, name="price-check", daemon=True).start()


def lookup(url: str, settings, http: Http | None = None) -> dict:
    """Für das Formular "Wunsch hinzufügen": Name, Preis und Lagerstand zu einer URL vorschlagen."""
    http = http or Http(settings.price_check_timeout_s)
    out = {"shop": wishlist.shop_from_url(url), "adapter": shops.pick_adapter(url, settings)}
    try:
        o = shops.fetch_offer(url, http, settings)
        out.update(ok=True, name=o.name, price=o.price, currency=o.currency, compare=o.compare,
                   stock=None if o.available is None else ("in" if o.available else "out"))
    except shops.Skipped as ex:
        out.update(ok=False, message=f"Dieser Shop wird nicht automatisch abgefragt ({ex}). Bitte selbst ausfüllen.")
    except Exception as ex:
        out.update(ok=False, message=f"Keine Daten gefunden: {ex}")
    return out
