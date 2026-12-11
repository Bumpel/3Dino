"""Routen für 3D-Modelle: Liste, Details, Hochladen, Bearbeiten, Dateien für den Viewer und zum Download."""
from __future__ import annotations

import sqlite3
import urllib.parse
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .. import models3d, storage
from ..auth import current_user
from ..db import get_db
from ..users import User

router = APIRouter(tags=["3D-Modelle"])

MIME = {".stl": "model/stl", ".obj": "model/obj", ".3mf": "model/3mf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".png": "image/png", ".webp": "image/webp"}


class ModelIn(BaseModel):
    title: str | None = None
    description: str | None = None
    faction: str | None = None
    category: str | None = None
    scale: str | None = None
    tags: str | None = None


def _settings(request: Request):
    return request.app.state.settings


def _model_or_404(db, model_id: int) -> dict:
    m = models3d.get(db, model_id)
    if not m:
        raise HTTPException(404, "Modell nicht gefunden.")
    return m


def _editable(db, model_id: int, user: User) -> dict:
    m = _model_or_404(db, model_id)
    if not models3d.can_edit(user, m):
        raise HTTPException(403, "Nur wer das Modell hochgeladen hat (oder ein Admin) darf es ändern.")
    return m


def _store(request: Request, model_id: int, uploads: list[UploadFile]) -> list[storage.StoredFile]:
    s = _settings(request)
    folder = storage.model_dir(s.models_dir, model_id)
    saved: list[storage.StoredFile] = []
    try:
        for up in uploads:
            saved += storage.save_upload(up.file, up.filename or "datei", folder, s.max_upload_mb << 20, s.max_zip_entries)
    except Exception:
        storage.delete_files(folder, *[f.stored_name for f in saved], *[f.view_name for f in saved])
        raise
    return saved


@router.get("/api/models")
def list_models(request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    """Suche und Filter: ?q=&faction=&category=&owner=&sort=new|old|name|updated&limit=&offset="""
    return models3d.search(db, dict(request.query_params))


@router.get("/api/models/facets")
def facets(db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    return models3d.facets(db)


@router.get("/api/models/{model_id}")
def detail(model_id: int, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    m = _model_or_404(db, model_id)
    m["can_edit"] = models3d.can_edit(user, m)
    return m


@router.post("/api/models")
def create(request: Request, title: str = Form(...), description: str = Form(""), faction: str = Form(""),
           category: str = Form(""), scale: str = Form(""), tags: str = Form(""),
           files: list[UploadFile] = File(...), db: sqlite3.Connection = Depends(get_db),
           user: User = Depends(current_user)):
    """Neues Modell mit einer oder mehreren Dateien (STL, OBJ, 3MF, Bilder oder eine ZIP davon)."""
    if not files:
        raise HTTPException(400, "Bitte mindestens eine Datei auswählen.")
    model_id = models3d.create(db, user, {"title": title, "description": description, "faction": faction,
                                          "category": category, "scale": scale, "tags": tags})
    try:
        saved = _store(request, model_id, files)
    except Exception:
        models3d.delete(db, model_id)
        storage.delete_model_dir(_settings(request).models_dir, model_id)
        raise
    models3d.add_files(db, model_id, saved)
    return {"id": model_id, "files": len(saved), "errors": [f"{f.original_name}: {f.error}" for f in saved if f.error]}


@router.patch("/api/models/{model_id}")
def update(model_id: int, body: ModelIn, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    _editable(db, model_id, user)
    models3d.update(db, model_id, body.model_dump(exclude_unset=True))
    return {"ok": True}


@router.delete("/api/models/{model_id}")
def delete(model_id: int, request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    _editable(db, model_id, user)
    models3d.delete(db, model_id)
    storage.delete_model_dir(_settings(request).models_dir, model_id)
    return {"ok": True}


@router.post("/api/models/{model_id}/files")
def add_files(model_id: int, request: Request, files: list[UploadFile] = File(...),
              db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    _editable(db, model_id, user)
    saved = _store(request, model_id, files)
    models3d.add_files(db, model_id, saved)
    return {"files": len(saved), "errors": [f"{f.original_name}: {f.error}" for f in saved if f.error]}


@router.delete("/api/models/{model_id}/files/{file_id}")
def delete_file(model_id: int, file_id: int, request: Request, db: sqlite3.Connection = Depends(get_db),
                user: User = Depends(current_user)):
    _editable(db, model_id, user)
    f = models3d.get_file(db, file_id)
    if not f or f["model_id"] != model_id:
        raise HTTPException(404, "Datei nicht gefunden.")
    models3d.delete_file(db, file_id)
    storage.delete_files(storage.model_dir(_settings(request).models_dir, model_id), f["stored_name"], f["view_name"])
    models3d.refresh_search(db, model_id)
    return {"ok": True}


@router.put("/api/models/{model_id}/thumbnail")
async def put_thumbnail(model_id: int, request: Request, db: sqlite3.Connection = Depends(get_db),
                        user: User = Depends(current_user)):
    """Vorschaubild setzen. Der Browser rendert es selbst aus der 3D-Ansicht und schickt es als PNG/WebP."""
    m = _editable(db, model_id, user)
    s = _settings(request)
    data = await request.body()
    name = storage.save_thumbnail(storage.model_dir(s.models_dir, model_id), data, request.headers.get("content-type"),
                                  m["thumbnail"], s.max_thumbnail_kb << 10)
    models3d.set_thumbnail(db, model_id, name)
    return {"thumbnail": name}


@router.get("/api/models/{model_id}/thumbnail/{name}")
def get_thumbnail(model_id: int, name: str, request: Request, db: sqlite3.Connection = Depends(get_db),
                  user: User = Depends(current_user)):
    m = _model_or_404(db, model_id)
    if not m["thumbnail"] or name != m["thumbnail"]:
        raise HTTPException(404)
    path = storage.model_dir(_settings(request).models_dir, model_id) / m["thumbnail"]
    # Der Name ändert sich bei jedem neuen Bild, deshalb darf der Browser es lange zwischenspeichern.
    return FileResponse(path, headers={"Cache-Control": "private, max-age=31536000, immutable"})


def _file_path(request: Request, f: dict, view: bool) -> Path:
    folder = storage.model_dir(_settings(request).models_dir, f["model_id"])
    return folder / Path((f["view_name"] if view and f["view_name"] else f["stored_name"])).name


@router.get("/api/files/{file_id}/view")
def view_file(file_id: int, request: Request, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    """Die Datei für den 3D-Viewer (bei 3MF die umgewandelte STL). Kopfzeile X-Mesh-Format sagt, welcher Loader passt."""
    f = models3d.get_file(db, file_id)
    if not f:
        raise HTTPException(404)
    fmt = ".stl" if f["view_name"] else f["ext"]
    return FileResponse(_file_path(request, f, True), media_type=MIME.get(fmt, "application/octet-stream"),
                        headers={"X-Mesh-Format": fmt, "Cache-Control": "private, max-age=86400"})


@router.get("/api/files/{file_id}/download")
def download_file(file_id: int, request: Request, db: sqlite3.Connection = Depends(get_db),
                  user: User = Depends(current_user)):
    f = models3d.get_file(db, file_id)
    if not f:
        raise HTTPException(404)
    name = f["original_name"].rsplit("/", 1)[-1]
    return FileResponse(_file_path(request, f, False), media_type=MIME.get(f["ext"], "application/octet-stream"),
                        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{urllib.parse.quote(name)}"})
