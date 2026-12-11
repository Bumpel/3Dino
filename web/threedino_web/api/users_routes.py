"""Routen für Benutzer: die Gruppe ansehen, das eigene Profil, Verwaltung durch Admins."""
from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from .. import users
from ..auth import current_user, require_admin
from ..db import get_db
from ..users import User

router = APIRouter(tags=["Benutzer"])


class ProfileIn(BaseModel):
    display_name: str | None = None
    email: str | None = None


class NewUserIn(BaseModel):
    username: str
    display_name: str | None = None
    email: str | None = None
    role: str = "member"


class AdminUserIn(BaseModel):
    display_name: str | None = None
    email: str | None = None
    role: str | None = None
    is_active: bool | None = None


@router.get("/api/users")
def group(db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    """Alle aktiven Mitglieder mit der Zahl ihrer Modelle und offenen Wünsche."""
    return users.stats(db)


@router.get("/api/users/me")
def me(user: User = Depends(current_user)):
    return user.private()


@router.patch("/api/users/me")
def update_me(body: ProfileIn, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    return users.update(db, user, body.model_dump(exclude_unset=True), by=user).private()


@router.get("/api/admin/users")
def admin_list(db: sqlite3.Connection = Depends(get_db), admin: User = Depends(require_admin)):
    return [u.private() for u in users.list_users(db, include_inactive=True)]


@router.post("/api/admin/users")
def admin_create(body: NewUserIn, db: sqlite3.Connection = Depends(get_db), admin: User = Depends(require_admin)):
    return users.create(db, body.username, body.display_name, body.role, body.email).private()


@router.patch("/api/admin/users/{user_id}")
def admin_update(user_id: int, body: AdminUserIn, db: sqlite3.Connection = Depends(get_db),
                 admin: User = Depends(require_admin)):
    target = users.get(db, user_id)
    if not target:
        raise HTTPException(404, "Benutzer nicht gefunden.")
    return users.update(db, target, body.model_dump(exclude_unset=True), by=admin).private()
