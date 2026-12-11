"""Routen für Wunschlisten und die Preisprüfung."""
from __future__ import annotations

import datetime
import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

from .. import users, wishlist
from ..auth import current_user, require_admin
from ..db import get_db, rows
from ..prices import checker
from ..users import User

router = APIRouter(tags=["Wunschliste"])


class ItemIn(BaseModel):
    name: str | None = None
    shop: str | None = None
    url: str | None = None
    price: float | str | None = None
    currency: str | None = None
    compare_price: float | str | None = None
    category: str | None = None
    faction: str | None = None
    description: str | None = None
    note: str | None = None
    availability: str | None = None
    stock: str | None = None
    bought: bool | None = None


class ImportIn(BaseModel):
    items: list
    replace: bool = False


class UrlIn(BaseModel):
    url: str


def _settings(request: Request):
    return request.app.state.settings


def _own_item(db, item_id: int, user: User) -> dict:
    it = wishlist.get(db, item_id)
    if not it:
        raise HTTPException(404, "Eintrag nicht gefunden.")
    if it["user_id"] != user.id:
        raise HTTPException(403, "Das ist nicht deine Wunschliste.")
    return it


@router.get("/api/wishlists/{user_id}")
def get_list(user_id: str, request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    """Die Wunschliste eines Mitglieds. `me` steht für die eigene."""
    uid = user.id if user_id == "me" else int(user_id) if user_id.isdigit() else None
    owner = users.get(db, uid) if uid else None
    if not owner or not owner.is_active:
        raise HTTPException(404, "Diese Wunschliste gibt es nicht.")
    return {"owner": owner.public(), "is_mine": owner.id == user.id, **wishlist.list_for(db, owner.id, request.app.state.settings)}


@router.post("/api/wishlist/items")
def add_item(body: ItemIn, request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    item_id = wishlist.create(db, user.id, body.model_dump(exclude_unset=True))
    return wishlist.get(db, item_id, _settings(request))


@router.patch("/api/wishlist/items/{item_id}")
def update_item(item_id: int, body: ItemIn, request: Request, db: sqlite3.Connection = Depends(get_db),
                user: User = Depends(current_user)):
    it = _own_item(db, item_id, user)
    wishlist.update(db, it, body.model_dump(exclude_unset=True))
    return wishlist.get(db, item_id, _settings(request))


@router.delete("/api/wishlist/items/{item_id}")
def delete_item(item_id: int, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    _own_item(db, item_id, user)
    wishlist.delete(db, item_id)
    return {"ok": True}


@router.get("/api/wishlist/items/{item_id}/history")
def item_history(item_id: int, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    if not wishlist.get(db, item_id):
        raise HTTPException(404)
    return wishlist.history(db, item_id)


@router.post("/api/wishlist/items/{item_id}/check")
def check_item(item_id: int, request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    """Prüft einen einzelnen Eintrag sofort (dauert ein paar Sekunden)."""
    _own_item(db, item_id, user)
    s = _settings(request)
    run = checker.run_check(s.db_path, s, trigger="item", started_by=user.id, item_ids=[item_id])
    return {"run": {k: run[k] for k in ("checked", "changed", "skipped", "errors")}, "log": run["log"],
            "item": wishlist.get(db, item_id, request.app.state.settings)}


@router.post("/api/wishlist/check")
def check_mine(request: Request, user: User = Depends(current_user)):
    """Prüft die eigene Liste im Hintergrund. Fortschritt: GET /api/prices/status"""
    s = _settings(request)
    checker.start_in_background(s.db_path, s, trigger="user", started_by=user.id, user_id=user.id)
    return {"started": True}


@router.post("/api/wishlist/lookup")
def lookup(body: UrlIn, request: Request, user: User = Depends(current_user)):
    """Schlägt Name, Preis und Lagerstand zu einer Produkt-URL vor (für das Formular)."""
    try:
        wishlist.clean({"name": "x", "url": body.url})
    except wishlist.WishError as ex:
        raise HTTPException(400, str(ex))
    return checker.lookup(body.url, _settings(request))


@router.post("/api/wishlist/import")
def import_items(body: ImportIn, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    """Importiert Einträge im Format der alten wunschliste.json in die eigene Liste."""
    return wishlist.import_items(db, user.id, body.items, replace=body.replace)


@router.get("/api/wishlist/export")
def export_items(db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    name = f"wunschliste-{user.username}-{datetime.date.today().isoformat()}.json"
    return Response(wishlist.dumps(wishlist.export_items(db, user.id)), media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/api/prices/status")
def price_status(request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    sched = getattr(request.app.state, "scheduler", None)
    return {**checker.STATUS, "next_run_at": sched.next_run_at() if sched else None,
            "interval_hours": _settings(request).price_check_hours, "last_run": wishlist.last_run(db)}


@router.get("/api/admin/price-runs")
def price_runs(db: sqlite3.Connection = Depends(get_db), admin: User = Depends(require_admin)):
    return rows(db.execute("""SELECT r.id, r.started_at, r.finished_at, r.trigger, r.checked, r.changed, r.skipped, r.errors,
                              u.display_name started_by FROM price_runs r LEFT JOIN users u ON u.id=r.started_by
                              ORDER BY r.id DESC LIMIT 50"""))


@router.get("/api/admin/price-runs/{run_id}")
def price_run(run_id: int, db: sqlite3.Connection = Depends(get_db), admin: User = Depends(require_admin)):
    r = db.execute("SELECT * FROM price_runs WHERE id=?", (run_id,)).fetchone()
    if not r:
        raise HTTPException(404)
    return dict(r)


@router.post("/api/admin/price-check")
def price_check_all(request: Request, admin: User = Depends(require_admin)):
    """Prüft alle Wunschlisten jetzt im Hintergrund."""
    s = _settings(request)
    checker.start_in_background(s.db_path, s, trigger="manual", started_by=admin.id)
    return {"started": True}
