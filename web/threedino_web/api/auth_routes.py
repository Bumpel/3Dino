"""Routen für An- und Abmeldung. Die Logik dahinter steht in auth.py."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel

from .. import auth, users
from ..db import get_db
from ..users import User

router = APIRouter(prefix="/api/auth", tags=["Anmeldung"])


class LoginIn(BaseModel):
    username: str
    password: str | None = None


class SetupIn(BaseModel):
    username: str
    display_name: str | None = None


class PasswordIn(BaseModel):
    old_password: str | None = None
    new_password: str


def _settings(request: Request):
    return request.app.state.settings


@router.get("/state")
def state(request: Request, db: sqlite3.Connection = Depends(get_db), user: User | None = Depends(auth.optional_user)):
    """Öffentlich: Wie meldet man sich an, gibt es schon Benutzer, und wer bin ich (falls angemeldet)?"""
    return {"auth_mode": _settings(request).auth_mode, "has_users": users.count(db) > 0,
            "user": user.private() if user else None}


@router.get("/dev-users")
def dev_users(request: Request, db: sqlite3.Connection = Depends(get_db)):
    """Nur im Modus "dev": Liste der Namen für die Auswahl auf der Login-Seite."""
    if _settings(request).auth_mode != "dev":
        raise HTTPException(404)
    return [u.public() for u in users.list_users(db)]


@router.post("/setup")
def setup(body: SetupIn, request: Request, response: Response, db: sqlite3.Connection = Depends(get_db)):
    """Erster Start im Modus "dev": legt den ersten Admin an und meldet ihn an. Geht nur, solange es keine Benutzer gibt.
    Im Modus "password" den ersten Admin per Kommandozeile anlegen: python -m threedino_web user add NAME --admin"""
    s = _settings(request)
    if s.auth_mode != "dev" or users.count(db) > 0:
        raise HTTPException(403, "Einrichtung ist nicht (mehr) möglich.")
    user = users.create(db, body.username, body.display_name, role="admin")
    auth.set_cookie(response, auth.create_session(db, user, s.session_days, request.headers.get("user-agent")),
                    s.session_days, s.cookie_secure)
    return {"user": user.private()}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: sqlite3.Connection = Depends(get_db)):
    s = _settings(request)
    user = auth.check_credentials(db, s.auth_mode, body.username, body.password)
    if not user:
        raise HTTPException(401, "Benutzername oder Passwort stimmt nicht.")
    token = auth.create_session(db, user, s.session_days, request.headers.get("user-agent"))
    auth.set_cookie(response, token, s.session_days, s.cookie_secure)
    return {"user": user.private()}


@router.post("/logout")
def logout(request: Request, response: Response, db: sqlite3.Connection = Depends(get_db)):
    auth.end_session(db, request.cookies.get(auth.COOKIE))
    auth.clear_cookie(response)
    return {"ok": True}


@router.post("/password")
def change_password(body: PasswordIn, request: Request, db: sqlite3.Connection = Depends(get_db),
                    user: User = Depends(auth.current_user)):
    """Eigenes Passwort ändern. Antwortet mit 501, bis auth.hash_password implementiert ist."""
    s = _settings(request)
    if s.auth_mode == "password" and not auth.check_credentials(db, s.auth_mode, user.username, body.old_password):
        raise HTTPException(400, "Das bisherige Passwort stimmt nicht.")
    auth.set_password(db, user, body.new_password)
    return {"ok": True}
