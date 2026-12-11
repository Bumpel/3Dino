"""Das Benutzer-System: Anlegen, Ändern, Rollen, Deaktivieren.

Hier steht bewusst nichts über Passwörter oder Sessions. Das gehört zur Authentifizierung in auth.py.
Rollen:
  * admin  – darf Benutzer verwalten, alle Modelle bearbeiten und die Preisprüfung für alle starten
  * member – darf Modelle hochladen, eigene Modelle bearbeiten und eine eigene Wunschliste führen
"""
from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass

from .db import now, rows

ROLES = ("admin", "member")
USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")


class UserError(ValueError):
    """Ungültige Eingabe, z. B. ein vergebener Benutzername. Die API macht daraus HTTP 400."""


@dataclass
class User:
    id: int
    username: str
    display_name: str
    email: str | None
    role: str
    is_active: bool
    created_at: float
    last_login_at: float | None

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    def public(self) -> dict:
        """Was andere Gruppenmitglieder über einen Benutzer sehen dürfen."""
        return {"id": self.id, "username": self.username, "display_name": self.display_name, "role": self.role}

    def private(self) -> dict:
        """Was der Benutzer selbst und Admins sehen."""
        return {**self.public(), "email": self.email, "is_active": self.is_active,
                "created_at": self.created_at, "last_login_at": self.last_login_at}


COLS = "id, username, display_name, email, role, is_active, created_at, last_login_at"


def _from_row(r) -> User | None:
    if r is None:
        return None
    d = dict(r)
    d["is_active"] = bool(d["is_active"])
    return User(**d)


def normalize_username(name: str) -> str:
    name = (name or "").strip().lower()
    if not USERNAME_RE.match(name):
        raise UserError("Benutzername: 3 bis 32 Zeichen, nur a-z, 0-9, Punkt, Minus und Unterstrich, "
                        "am Anfang ein Buchstabe oder eine Ziffer.")
    return name


def _clean_display(name: str | None, fallback: str) -> str:
    name = (name or "").strip()[:60]
    return name or fallback


def _clean_email(email: str | None) -> str | None:
    email = (email or "").strip()
    if not email:
        return None
    if len(email) > 200 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise UserError("Diese E-Mail-Adresse sieht nicht gültig aus.")
    return email


def get(db: sqlite3.Connection, user_id: int) -> User | None:
    return _from_row(db.execute(f"SELECT {COLS} FROM users WHERE id=?", (user_id,)).fetchone())


def get_by_username(db: sqlite3.Connection, username: str) -> User | None:
    return _from_row(db.execute(f"SELECT {COLS} FROM users WHERE username=?", ((username or "").strip(),)).fetchone())


def list_users(db: sqlite3.Connection, include_inactive: bool = False) -> list[User]:
    where = "" if include_inactive else "WHERE is_active=1"
    return [_from_row(r) for r in db.execute(f"SELECT {COLS} FROM users {where} ORDER BY lower(display_name)")]


def count(db: sqlite3.Connection) -> int:
    return db.execute("SELECT count(*) FROM users").fetchone()[0]


def create(db: sqlite3.Connection, username: str, display_name: str | None = None, role: str = "member",
           email: str | None = None) -> User:
    username = normalize_username(username)
    if role not in ROLES:
        raise UserError(f"Unbekannte Rolle: {role}")
    if get_by_username(db, username):
        raise UserError(f"Den Benutzernamen „{username}“ gibt es schon.")
    cur = db.execute("INSERT INTO users(username, display_name, email, role, created_at) VALUES(?,?,?,?,?)",
                     (username, _clean_display(display_name, username), _clean_email(email), role, now()))
    db.commit()
    return get(db, cur.lastrowid)


def update(db: sqlite3.Connection, user: User, changes: dict, by: User) -> User:
    """Ändert einen Benutzer. `by` ist, wer die Änderung macht: Rolle und Aktiv-Status dürfen nur Admins ändern."""
    sets, args = [], []
    if "display_name" in changes:
        sets.append("display_name=?")
        args.append(_clean_display(changes["display_name"], user.username))
    if "email" in changes:
        sets.append("email=?")
        args.append(_clean_email(changes["email"]))
    if "role" in changes or "is_active" in changes:
        if not by.is_admin:
            raise PermissionError("Nur Admins dürfen Rollen und den Status ändern.")
        role = changes.get("role", user.role)
        active = bool(changes.get("is_active", user.is_active))
        if role not in ROLES:
            raise UserError(f"Unbekannte Rolle: {role}")
        # Es muss immer mindestens ein aktiver Admin übrig bleiben, sonst kann niemand mehr verwalten.
        if user.is_admin and user.is_active and (role != "admin" or not active):
            others = db.execute("SELECT count(*) FROM users WHERE role='admin' AND is_active=1 AND id!=?",
                                (user.id,)).fetchone()[0]
            if not others:
                raise UserError("Das ist der letzte aktive Admin. Mach erst jemand anderen zum Admin.")
        sets += ["role=?", "is_active=?"]
        args += [role, int(active)]
    if sets:
        db.execute(f"UPDATE users SET {', '.join(sets)} WHERE id=?", args + [user.id])
        if "is_active" in changes and not changes["is_active"]:
            db.execute("DELETE FROM sessions WHERE user_id=?", (user.id,))  # sofort abmelden
        db.commit()
    return get(db, user.id)


def touch_login(db: sqlite3.Connection, user_id: int) -> None:
    db.execute("UPDATE users SET last_login_at=? WHERE id=?", (now(), user_id))
    db.commit()


def stats(db: sqlite3.Connection) -> list[dict]:
    """Übersicht für die Gruppe: wer hat wie viele Modelle und Wünsche."""
    return rows(db.execute("""
        SELECT u.id, u.username, u.display_name, u.role,
          (SELECT count(*) FROM models m WHERE m.owner_id=u.id) models,
          (SELECT count(*) FROM wishlist_items w WHERE w.user_id=u.id AND w.bought=0 AND w.category!='links') wishes
        FROM users u WHERE u.is_active=1 ORDER BY lower(u.display_name)"""))
