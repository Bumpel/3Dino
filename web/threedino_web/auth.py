"""Anmeldung (Authentifizierung) und Sessions.

╔══════════════════════════════════════════════════════════════════════════════════════════════╗
║  HIER BAUST DU DEINE EIGENE AUTHENTIFIZIERUNG EIN.                                           ║
║  Schritt-für-Schritt-Anleitung: docs/05-benutzer-und-auth.md                                 ║
╚══════════════════════════════════════════════════════════════════════════════════════════════╝

Was schon fertig ist:
  * Sessions: Nach erfolgreichem Login bekommt der Browser ein zufälliges Token als HttpOnly-Cookie.
    In der Datenbank steht nur der SHA-256-Hash davon (Tabelle `sessions`).
  * `current_user` – FastAPI-Abhängigkeit, die jede geschützte Route nutzt. Ohne gültige Session: HTTP 401.
  * `require_admin` – wie `current_user`, aber nur für Admins (sonst HTTP 403).
  * Modus "dev": Login nur mit dem Benutzernamen, ohne Passwort. Damit kann die Gruppe die Seite schon
    benutzen und testen, solange die echte Anmeldung noch fehlt. NICHT offen ins Internet stellen!

Was du implementierst (Modus "password"):
  * `hash_password` / `verify_password`  – Passwort sicher speichern und prüfen
  * `check_credentials`                  – Login prüfen (Teil für "password")
  * optional: Passwort ändern, Registrierung/Einladung, Login-Sperre nach Fehlversuchen, ...
"""
from __future__ import annotations

import hashlib
import secrets
import sqlite3

from fastapi import Depends, HTTPException, Request, Response

from . import users
from .db import get_db, now
from .users import User

COOKIE = "threedino_session"


class NotImplementedYet(Exception):
    """Ein Teil der Authentifizierung fehlt noch. Die API antwortet dann mit HTTP 501 und diesem Text."""


# ─────────────────────────────────────────────────────────────────────────────────────────────
# DEIN TEIL: Passwörter
# ─────────────────────────────────────────────────────────────────────────────────────────────

def hash_password(password: str) -> str:
    """Macht aus einem Klartext-Passwort einen speicherbaren Hash (Spalte users.password_hash).

    TODO: implementieren. Tipps in docs/05-benutzer-und-auth.md, z. B. hashlib.scrypt mit zufälligem Salt
    aus der Standardbibliothek, oder die Bibliothek argon2-cffi. Niemals das Passwort selbst speichern und
    keinen schnellen Hash wie sha256 allein verwenden.
    """
    raise NotImplementedYet("Passwörter sind noch nicht implementiert (auth.hash_password).")


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Prüft ein eingegebenes Passwort gegen den gespeicherten Hash.

    TODO: implementieren. Zum Vergleichen `secrets.compare_digest` nutzen (gleich lange Laufzeit).
    """
    raise NotImplementedYet("Passwörter sind noch nicht implementiert (auth.verify_password).")


def set_password(db: sqlite3.Connection, user: User, password: str) -> None:
    """Speichert ein neues Passwort für einen Benutzer. Wird von `/api/auth/password` und der CLI genutzt."""
    # TODO: Regeln für Passwörter festlegen (Mindestlänge usw.), dann hashen und speichern:
    pw_hash = hash_password(password)
    db.execute("UPDATE users SET password_hash=? WHERE id=?", (pw_hash, user.id))
    # Nach einer Passwortänderung alle anderen Sessions beenden ist eine gute Idee.
    db.commit()


def check_credentials(db: sqlite3.Connection, mode: str, username: str, password: str | None) -> User | None:
    """Gibt den Benutzer zurück, wenn der Login stimmt, sonst None. Wird von POST /api/auth/login aufgerufen."""
    user = users.get_by_username(db, username)
    if mode == "dev":
        # Entwicklungsmodus: der Name reicht. Absichtlich unsicher, nur für die Zeit bis zur echten Anmeldung.
        return user if user and user.is_active else None

    # ── Modus "password" ── TODO: dein Code. Ein möglicher Ablauf:
    #   1. Benutzer nicht gefunden oder inaktiv -> None (trotzdem einmal verify_password mit einem
    #      Dummy-Hash aufrufen, damit man an der Antwortzeit nicht erkennt, ob es den Namen gibt)
    #   2. Passwort-Hash aus der Datenbank holen
    #   3. verify_password(password, hash) -> bei Erfolg den Benutzer zurückgeben
    stored = None
    if user:
        stored = db.execute("SELECT password_hash FROM users WHERE id=?", (user.id,)).fetchone()[0]
    if user and user.is_active and stored and verify_password(password or "", stored):
        return user
    return None


# ─────────────────────────────────────────────────────────────────────────────────────────────
# FERTIG: Sessions
# ─────────────────────────────────────────────────────────────────────────────────────────────

def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(db: sqlite3.Connection, user: User, days: int, user_agent: str | None = None) -> str:
    """Legt eine Session an und gibt das geheime Token zurück (kommt ins Cookie)."""
    token = secrets.token_urlsafe(32)
    t = now()
    db.execute("INSERT INTO sessions(token_hash, user_id, created_at, expires_at, last_seen_at, user_agent) "
               "VALUES(?,?,?,?,?,?)", (_hash_token(token), user.id, t, t + days * 86400, t, (user_agent or "")[:200]))
    db.execute("DELETE FROM sessions WHERE expires_at<?", (t,))  # abgelaufene gleich mit aufräumen
    db.commit()
    users.touch_login(db, user.id)
    return token


def end_session(db: sqlite3.Connection, token: str | None) -> None:
    if token:
        db.execute("DELETE FROM sessions WHERE token_hash=?", (_hash_token(token),))
        db.commit()


def user_for_token(db: sqlite3.Connection, token: str | None) -> User | None:
    if not token:
        return None
    r = db.execute("SELECT user_id, expires_at, last_seen_at FROM sessions WHERE token_hash=?",
                   (_hash_token(token),)).fetchone()
    if not r or r["expires_at"] < now():
        return None
    user = users.get(db, r["user_id"])
    if not user or not user.is_active:
        return None
    if now() - r["last_seen_at"] > 3600:  # nicht bei jeder Anfrage schreiben
        db.execute("UPDATE sessions SET last_seen_at=? WHERE token_hash=?", (now(), _hash_token(token)))
        db.commit()
    return user


def set_cookie(response: Response, token: str, days: int, secure: bool) -> None:
    response.set_cookie(COOKIE, token, max_age=days * 86400, httponly=True, samesite="lax", secure=secure, path="/")


def clear_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE, path="/")


# ─────────────────────────────────────────────────────────────────────────────────────────────
# FERTIG: Abhängigkeiten für die Routen
# ─────────────────────────────────────────────────────────────────────────────────────────────

def optional_user(request: Request, db: sqlite3.Connection = Depends(get_db)) -> User | None:
    return user_for_token(db, request.cookies.get(COOKIE))


def current_user(user: User | None = Depends(optional_user)) -> User:
    """Jede geschützte Route hängt hiervon ab: `def route(user: User = Depends(current_user))`."""
    if user is None:
        raise HTTPException(401, "Bitte melde dich an.")
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(403, "Nur für Admins.")
    return user
