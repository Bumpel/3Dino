"""Wunschlisten: jeder Benutzer hat eine eigene Liste. Alle in der Gruppe dürfen sie ansehen,
ändern darf sie nur der Besitzer.

Die Felder entsprechen der bisherigen `wunschliste.json` (siehe docs/07-wunschliste-und-preise.md), damit
der Import ohne Umbauen klappt.
"""
from __future__ import annotations

import datetime
import json
import sqlite3
import urllib.parse

from .db import now, rows
from .prices import currency, shops

CATEGORIES = ("kits", "heads", "body", "weapons", "basing", "tools", "other", "links")
STOCK = ("in", "out", "late", "unknown")
TEXT_FIELDS = {"name": 300, "shop": 120, "url": 2000, "faction": 120, "description": 2000, "note": 1000,
               "availability": 300, "added_at": 10}
CURRENCIES = ("EUR", "GBP", "USD", "CHF", "PLN", "SEK", "DKK", "CZK")


class WishError(ValueError):
    pass


def _num(v, field: str):
    if v in (None, ""):
        return None
    try:
        x = float(str(v).replace(",", "."))
    except ValueError:
        raise WishError(f"{field}: keine gültige Zahl.")
    if x < 0 or x > 1_000_000:
        raise WishError(f"{field}: Wert außerhalb des erlaubten Bereichs.")
    return round(x, 2)


def shop_from_url(url: str | None) -> str | None:
    host = urllib.parse.urlparse(url or "").netloc.lower().removeprefix("www.")
    return host or None


def clean(fields: dict, partial: bool = False) -> dict:
    out = {}
    for k, limit in TEXT_FIELDS.items():
        if k in fields:
            v = "" if fields[k] is None else str(fields[k]).strip()
            out[k] = v[:limit] or None
    if out.get("url"):
        u = urllib.parse.urlparse(out["url"])
        if u.scheme not in ("http", "https") or not u.netloc:
            raise WishError("Die Adresse muss mit http:// oder https:// beginnen.")
    for k in ("price", "compare_price"):
        if k in fields:
            out[k] = _num(fields[k], "Preis" if k == "price" else "Streichpreis")
    if "currency" in fields:
        c = (fields["currency"] or "EUR").strip().upper()
        if c not in CURRENCIES:
            raise WishError(f"Unbekannte Währung: {c}")
        out["currency"] = c
    if "category" in fields:
        c = fields["category"] or "other"
        if c not in CATEGORIES:
            raise WishError(f"Unbekannte Kategorie: {c}")
        out["category"] = c
    if "stock" in fields:
        s = fields["stock"] or "unknown"
        if s not in STOCK:
            raise WishError(f"Unbekannter Lagerstand: {s}")
        out["stock"] = s
    if "bought" in fields:
        out["bought"] = 1 if fields["bought"] else 0
    if not partial and not out.get("name"):
        raise WishError("Ein Wunsch braucht einen Namen.")
    if partial and "name" in out and not out["name"]:
        raise WishError("Ein Wunsch braucht einen Namen.")
    if not partial and not out.get("shop") and out.get("url"):
        out["shop"] = shop_from_url(out["url"])
    return out


def _decorate(db: sqlite3.Connection, items: list[dict], settings=None) -> list[dict]:
    rates = currency.cached_rates(db)
    for it in items:
        it["price_eur"] = currency.to_eur(it["price"], it["currency"], rates)
        it["bought"] = bool(it["bought"])
        # Kann die Preisprüfung diesen Eintrag abfragen? (Shops mit Bot-Schutz nicht)
        it["auto_check"] = bool(it["url"]) and it["category"] != "links" and shops.pick_adapter(it["url"], settings) != "skip"
    return items


def get(db: sqlite3.Connection, item_id: int, settings=None) -> dict | None:
    r = db.execute("SELECT * FROM wishlist_items WHERE id=?", (item_id,)).fetchone()
    return _decorate(db, [dict(r)], settings)[0] if r else None


def list_for(db: sqlite3.Connection, user_id: int, settings=None) -> dict:
    items = _decorate(db, rows(db.execute("SELECT * FROM wishlist_items WHERE user_id=? ORDER BY added_at DESC, id DESC",
                                          (user_id,))), settings)
    return {"items": items, "totals": totals(items), "last_run": last_run(db)}


def totals(items: list[dict]) -> dict:
    """Summen der offenen Wünsche (nicht gekauft, keine Links), insgesamt und je Shop, in Euro."""
    open_items = [i for i in items if not i["bought"] and i["category"] != "links"]
    shops: dict[str, dict] = {}
    for i in open_items:
        s = shops.setdefault(i["shop"] or "Ohne Shop", {"shop": i["shop"] or "Ohne Shop", "sum": 0.0, "count": 0, "unknown": 0})
        s["count"] += 1
        if i["price_eur"] is None:
            s["unknown"] += 1
        else:
            s["sum"] = round(s["sum"] + i["price_eur"], 2)
    return {
        "open": len(open_items),
        "sum": round(sum(i["price_eur"] or 0 for i in open_items), 2),
        "sum_available": round(sum(i["price_eur"] or 0 for i in open_items if i["stock"] != "out"), 2),
        "unknown": sum(1 for i in open_items if i["price_eur"] is None),
        "bought": sum(1 for i in items if i["bought"]),
        "cheaper": sum(1 for i in open_items if i["previous_price"] is not None and i["price"] is not None
                       and i["price"] < i["previous_price"]),
        "shops": sorted(shops.values(), key=lambda s: -s["sum"]),
    }


def last_run(db: sqlite3.Connection) -> dict | None:
    r = db.execute("SELECT * FROM price_runs WHERE finished_at IS NOT NULL AND trigger IN ('auto', 'manual', 'cli') "
                   "ORDER BY id DESC LIMIT 1").fetchone()
    if not r:
        return None
    d = dict(r)
    d.pop("log", None)
    return d


def add_history(db: sqlite3.Connection, item_id: int, price, cur, stock) -> None:
    """Neuer Eintrag im Preisverlauf, wenn sich etwas geändert hat oder der letzte von einem anderen Tag ist."""
    last = db.execute("SELECT checked_at, price, currency, stock FROM price_history WHERE item_id=? ORDER BY id DESC LIMIT 1",
                      (item_id,)).fetchone()
    t = now()
    if last and (last["price"], last["currency"], last["stock"]) == (price, cur, stock) and \
            datetime.date.fromtimestamp(last["checked_at"]) == datetime.date.fromtimestamp(t):
        return
    db.execute("INSERT INTO price_history(item_id, checked_at, price, currency, stock) VALUES(?,?,?,?,?)",
               (item_id, t, price, cur, stock))


def create(db: sqlite3.Connection, user_id: int, fields: dict, commit: bool = True) -> int:
    d = clean(fields)
    d.setdefault("added_at", datetime.date.today().isoformat())
    if "ext_id" in fields:
        d["ext_id"] = str(fields["ext_id"])[:120] if fields["ext_id"] else None
    t = now()
    cols = list(d)
    cur = db.execute(f"INSERT INTO wishlist_items(user_id, {', '.join(cols)}, created_at, updated_at) "
                     f"VALUES(?, {', '.join('?' * len(cols))}, ?, ?)", [user_id, *d.values(), t, t])
    if d.get("price") is not None:
        add_history(db, cur.lastrowid, d["price"], d.get("currency", "EUR"), d.get("stock", "unknown"))
    if commit:
        db.commit()
    return cur.lastrowid


def update(db: sqlite3.Connection, item: dict, fields: dict) -> None:
    d = clean(fields, partial=True)
    if not d:
        return
    db.execute(f"UPDATE wishlist_items SET {', '.join(f'{k}=?' for k in d)}, updated_at=? WHERE id=?",
               [*d.values(), now(), item["id"]])
    if ("price" in d and d["price"] != item["price"]) or ("currency" in d and d["currency"] != item["currency"]):
        add_history(db, item["id"], d.get("price", item["price"]), d.get("currency", item["currency"]),
                    d.get("stock", item["stock"]))
    db.commit()


def delete(db: sqlite3.Connection, item_id: int) -> None:
    db.execute("DELETE FROM wishlist_items WHERE id=?", (item_id,))
    db.commit()


def history(db: sqlite3.Connection, item_id: int) -> list[dict]:
    return rows(db.execute("SELECT checked_at, price, currency, stock FROM price_history WHERE item_id=? ORDER BY id",
                           (item_id,)))


# ── Import und Export im Format der alten wunschliste.json ────────────────────────────────────

IMPORT_MAP = {"name": "name", "shop": "shop", "url": "url", "price": "price", "cur": "currency", "note": "note",
              "cat": "category", "faction": "faction", "desc": "description", "avail": "availability",
              "stock": "stock", "added": "added_at", "bought": "bought"}


def import_items(db: sqlite3.Connection, user_id: int, data, replace: bool = False) -> dict:
    """Importiert eine Liste im Format der wunschliste.json. Einträge mit gleicher `id` werden aktualisiert
    statt doppelt angelegt. Gibt zurück, wie viele neu, aktualisiert und fehlerhaft waren."""
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        data = data["items"]
    if not isinstance(data, list):
        raise WishError("Erwartet wird eine JSON-Liste von Einträgen.")
    if len(data) > 5000:
        raise WishError("Zu viele Einträge auf einmal (höchstens 5000).")
    added = updated = 0
    errors: list[str] = []
    if replace:
        db.execute("DELETE FROM wishlist_items WHERE user_id=?", (user_id,))
    for n, raw in enumerate(data, 1):
        if not isinstance(raw, dict):
            errors.append(f"Eintrag {n}: kein Objekt")
            continue
        fields = {new: raw[old] for old, new in IMPORT_MAP.items() if old in raw}
        for new in IMPORT_MAP.values():  # das Export-Format (Feldnamen der Datenbank) geht auch
            if new in raw and new not in fields:
                fields[new] = raw[new]
        if fields.get("category") not in CATEGORIES:
            fields["category"] = "other"
        if fields.get("stock") not in STOCK:
            fields["stock"] = "unknown"
        ext_id = raw.get("id") if isinstance(raw.get("id"), str) else raw.get("ext_id")
        try:
            old = db.execute("SELECT * FROM wishlist_items WHERE user_id=? AND ext_id=?", (user_id, ext_id)).fetchone() \
                if ext_id else None
            if old:
                update(db, dict(old), fields)
                updated += 1
            else:
                create(db, user_id, {**fields, "ext_id": ext_id}, commit=False)
                added += 1
        except WishError as ex:
            errors.append(f"Eintrag {n} ({raw.get('name', '?')}): {ex}")
    db.commit()
    return {"added": added, "updated": updated, "errors": errors}


def export_items(db: sqlite3.Connection, user_id: int) -> list[dict]:
    out = []
    for r in db.execute("SELECT * FROM wishlist_items WHERE user_id=? ORDER BY id", (user_id,)):
        out.append({"id": r["ext_id"] or f"w{r['id']}", "name": r["name"], "shop": r["shop"], "url": r["url"],
                    "price": r["price"], "cur": r["currency"], "note": r["note"] or "", "cat": r["category"],
                    "faction": r["faction"], "desc": r["description"], "avail": r["availability"],
                    "stock": r["stock"], "added": r["added_at"], "bought": bool(r["bought"])})
    return out


def dumps(items: list[dict]) -> str:
    """Eine Zeile pro Eintrag, wie in der alten Datei: gut lesbar und gut in Git zu vergleichen."""
    return "[\n" + ",\n".join(json.dumps(x, ensure_ascii=False) for x in items) + "\n]\n"
