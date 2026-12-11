"""3D-Modelle in der Datenbank: suchen, anlegen, ändern, löschen.

Ein *Modell* ist ein Eintrag mit Titel, Fraktion usw. Es hat eine oder mehrere *Dateien* (Teile eines
Bausatzes, Bilder). Die Dateien selbst verwaltet storage.py.
"""
from __future__ import annotations

import sqlite3

from .db import now, rows
from .storage import StoredFile
from .users import User

EDITABLE = ("title", "description", "faction", "category", "scale", "tags")
SORTS = {"new": "m.created_at DESC", "old": "m.created_at", "name": "lower(m.title)", "updated": "m.updated_at DESC"}
LIST_COLS = """m.id, m.title, m.faction, m.category, m.scale, m.tags, m.thumbnail, m.created_at, m.updated_at,
  m.owner_id, u.display_name owner_name,
  (SELECT count(*) FROM model_files f WHERE f.model_id=m.id AND f.kind='mesh') parts,
  (SELECT count(*) FROM model_files f WHERE f.model_id=m.id AND f.kind='image') images,
  (SELECT f.id FROM model_files f WHERE f.model_id=m.id AND f.kind='image' ORDER BY f.position, f.id LIMIT 1) first_image"""


class ModelError(ValueError):
    pass


def _clean(fields: dict) -> dict:
    out = {}
    for k in EDITABLE:
        if k in fields:
            v = "" if fields[k] is None else str(fields[k]).strip()
            out[k] = v[:4000 if k == "description" else 200] or None
    if "title" in out and not out["title"]:
        raise ModelError("Ein Modell braucht einen Titel.")
    return out


def _search_text(d: dict, owner_name: str = "") -> str:
    return " ".join(str(d.get(k) or "") for k in EDITABLE + ("file_names",)).lower() + " " + owner_name.lower()


def can_edit(user: User, model: dict) -> bool:
    return user.is_admin or model["owner_id"] == user.id


def create(db: sqlite3.Connection, owner: User, fields: dict) -> int:
    d = _clean(fields)
    if not d.get("title"):
        raise ModelError("Ein Modell braucht einen Titel.")
    t = now()
    cols = list(d)
    cur = db.execute(f"INSERT INTO models(owner_id, {', '.join(cols)}, created_at, updated_at) "
                     f"VALUES(?, {', '.join('?' * len(cols))}, ?, ?)", [owner.id, *d.values(), t, t])
    db.commit()
    return cur.lastrowid


def add_files(db: sqlite3.Connection, model_id: int, files: list[StoredFile]) -> None:
    pos = db.execute("SELECT coalesce(max(position), -1) + 1 FROM model_files WHERE model_id=?", (model_id,)).fetchone()[0]
    for i, f in enumerate(files):
        db.execute("""INSERT INTO model_files(model_id, kind, original_name, stored_name, view_name, ext, bytes, sha1,
                      tris, dx, dy, dz, volume, error, position, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                   (model_id, f.kind, f.original_name, f.stored_name, f.view_name, f.ext, f.bytes, f.sha1,
                    f.tris, f.dx, f.dy, f.dz, f.volume, f.error, pos + i, now()))
    refresh_search(db, model_id)


def refresh_search(db: sqlite3.Connection, model_id: int) -> None:
    m = db.execute("SELECT m.*, u.display_name owner_name FROM models m JOIN users u ON u.id=m.owner_id WHERE m.id=?",
                   (model_id,)).fetchone()
    if not m:
        return
    d = dict(m)
    d["file_names"] = " ".join(r[0] for r in db.execute("SELECT original_name FROM model_files WHERE model_id=?", (model_id,)))
    db.execute("UPDATE models SET search=?, updated_at=? WHERE id=?", (_search_text(d, d["owner_name"]), now(), model_id))
    db.commit()


def update(db: sqlite3.Connection, model_id: int, fields: dict) -> None:
    d = _clean(fields)
    if d:
        db.execute(f"UPDATE models SET {', '.join(f'{k}=?' for k in d)} WHERE id=?", [*d.values(), model_id])
        db.commit()
        refresh_search(db, model_id)


def set_thumbnail(db: sqlite3.Connection, model_id: int, name: str | None) -> None:
    db.execute("UPDATE models SET thumbnail=? WHERE id=?", (name, model_id))
    db.commit()


def get(db: sqlite3.Connection, model_id: int) -> dict | None:
    r = db.execute("""SELECT m.*, u.display_name owner_name, u.username owner_username FROM models m
                      JOIN users u ON u.id=m.owner_id WHERE m.id=?""", (model_id,)).fetchone()
    if not r:
        return None
    d = dict(r)
    d.pop("search", None)
    d["files"] = rows(db.execute("""SELECT id, kind, original_name, ext, bytes, tris, dx, dy, dz, volume, error, position,
                                    view_name IS NOT NULL converted FROM model_files WHERE model_id=?
                                    ORDER BY kind DESC, position, id""", (model_id,)))
    return d


def get_file(db: sqlite3.Connection, file_id: int) -> dict | None:
    r = db.execute("SELECT f.*, m.owner_id FROM model_files f JOIN models m ON m.id=f.model_id WHERE f.id=?", (file_id,)).fetchone()
    return dict(r) if r else None


def delete_file(db: sqlite3.Connection, file_id: int) -> None:
    db.execute("DELETE FROM model_files WHERE id=?", (file_id,))
    db.commit()


def delete(db: sqlite3.Connection, model_id: int) -> None:
    db.execute("DELETE FROM models WHERE id=?", (model_id,))
    db.commit()


def search(db: sqlite3.Connection, p: dict) -> dict:
    where, args = [], []
    for term in (p.get("q") or "").lower().split():
        where.append("m.search LIKE ? ESCAPE '\\'")
        args.append("%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    for col in ("faction", "category"):
        if p.get(col):
            if p[col] == "(none)":
                where.append(f"m.{col} IS NULL")
            else:
                where.append(f"m.{col}=?")
                args.append(p[col])
    if p.get("owner"):
        where.append("m.owner_id=?")
        args.append(int(p["owner"]))
    w = ("WHERE " + " AND ".join(where)) if where else ""
    order = SORTS.get(p.get("sort") or "new", SORTS["new"])
    limit = max(1, min(int(p.get("limit") or 60), 200))
    offset = max(0, int(p.get("offset") or 0))
    total = db.execute(f"SELECT count(*) FROM models m {w}", args).fetchone()[0]
    items = rows(db.execute(f"SELECT {LIST_COLS} FROM models m JOIN users u ON u.id=m.owner_id {w} "
                            f"ORDER BY {order} LIMIT ? OFFSET ?", args + [limit, offset]))
    return {"total": total, "items": items}


def facets(db: sqlite3.Connection) -> dict:
    def g(col):
        return [{"v": r[0], "n": r[1]} for r in db.execute(
            f"SELECT coalesce({col}, '(none)'), count(*) FROM models GROUP BY 1 ORDER BY 2 DESC, 1")]
    return {
        "faction": g("faction"),
        "category": g("category"),
        "owner": [{"v": r[0], "label": r[1], "n": r[2]} for r in db.execute(
            "SELECT u.id, u.display_name, count(*) FROM models m JOIN users u ON u.id=m.owner_id GROUP BY 1 ORDER BY 3 DESC")],
        "total": db.execute("SELECT count(*) FROM models").fetchone()[0],
    }
