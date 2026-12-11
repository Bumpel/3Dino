"""Dateien von 3D-Modellen auf der Festplatte: speichern, für den Browser umwandeln, Maße berechnen.

Ablage:  <data_dir>/models/<model_id>/<zufälliger Name>.<ext>
         <data_dir>/models/<model_id>/<zufälliger Name>.view.stl   (umgewandelte Datei für den Viewer)
         <data_dir>/models/<model_id>/thumb.<png|webp|jpg>         (Vorschaubild)

Dateinamen aus dem Upload werden nie als Pfad benutzt, nur zur Anzeige gespeichert. So kann ein Name wie
"../../etc/passwd" keinen Schaden anrichten.

Die Umwandlung nutzt Funktionen der Desktop-App aus mmcore.py (3MF -> STL, Text-STL -> Binär-STL,
STL mit falscher Dreieckszahl reparieren).
"""
from __future__ import annotations

import hashlib
import os
import shutil
import sys
import uuid
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Iterator

import numpy as np

from .config import REPO_ROOT

if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
from mmcore import (STL_RECORD, convert_3mf, repair_stl, stl_is_text,  # noqa: E402
                    stl_true_count, text_stl_to_binary)

MESH_EXT = {".stl", ".obj", ".3mf"}
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
ARCHIVE_EXT = {".zip"}
ALLOWED_EXT = MESH_EXT | IMAGE_EXT | ARCHIVE_EXT
THUMB_TYPES = {"image/png": ".png", "image/webp": ".webp", "image/jpeg": ".jpg"}


class StorageError(ValueError):
    """Eine Datei kann nicht angenommen werden. Die API macht daraus HTTP 400."""


@dataclass
class StoredFile:
    kind: str            # mesh | image
    original_name: str
    stored_name: str
    ext: str
    bytes: int
    sha1: str
    view_name: str | None = None
    tris: int | None = None
    dx: float | None = None
    dy: float | None = None
    dz: float | None = None
    volume: float | None = None
    error: str | None = None


def model_dir(models_root: Path, model_id: int) -> Path:
    return models_root / str(int(model_id))


def clean_name(name: str) -> str:
    """Nur der letzte Teil eines Pfads, ohne Steuerzeichen. Nur für Anzeige und Download-Namen."""
    base = (name or "").replace("\\", "/").rsplit("/", 1)[-1]
    base = "".join(c for c in base if c.isprintable() and c not in '<>:"|?*').strip(" .")
    return base[:150] or "datei"


def _copy_limited(src: BinaryIO, dest: Path, limit: int) -> tuple[int, str]:
    """Kopiert höchstens `limit` Bytes, sonst Abbruch. Gibt Größe und SHA-1 zurück."""
    h = hashlib.sha1()
    size = 0
    with open(dest, "wb") as out:
        while chunk := src.read(1 << 20):
            size += len(chunk)
            if size > limit:
                raise StorageError(f"Datei ist größer als {limit >> 20} MB.")
            h.update(chunk)
            out.write(chunk)
    return size, h.hexdigest()


def save_upload(src: BinaryIO, filename: str, folder: Path, max_bytes: int, max_zip_entries: int) -> list[StoredFile]:
    """Speichert eine hochgeladene Datei. Eine ZIP wird ausgepackt (nur Modelle und Bilder darin).
    Gibt eine Liste zurück, weil eine ZIP viele Dateien enthalten kann."""
    name = clean_name(filename)
    ext = os.path.splitext(name)[1].lower()
    if ext not in ALLOWED_EXT:
        raise StorageError(f"{name}: Dateityp {ext or '(ohne Endung)'} wird nicht unterstützt. "
                           f"Erlaubt: {', '.join(sorted(ALLOWED_EXT))}")
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / f"upload-{uuid.uuid4().hex}.part"
    try:
        size, sha = _copy_limited(src, tmp, max_bytes)
        if ext == ".zip":
            return list(_unpack_zip(tmp, name, folder, max_bytes, max_zip_entries))
        stored = f"{uuid.uuid4().hex}{ext}"
        tmp.replace(folder / stored)
        return [_process(folder, name, stored, ext, size, sha)]
    finally:
        tmp.unlink(missing_ok=True)


def _unpack_zip(path: Path, zip_name: str, folder: Path, max_bytes: int, max_entries: int) -> Iterator[StoredFile]:
    if not zipfile.is_zipfile(path):
        raise StorageError(f"{zip_name}: keine gültige ZIP-Datei.")
    with zipfile.ZipFile(path) as z:
        members = [i for i in z.infolist() if not i.is_dir() and "__macosx/" not in i.filename.lower()
                   and not clean_name(i.filename).startswith("._")
                   and os.path.splitext(i.filename)[1].lower() in (MESH_EXT | IMAGE_EXT)]
        if not members:
            raise StorageError(f"{zip_name}: enthält keine STL-, OBJ-, 3MF- oder Bilddateien.")
        if len(members) > max_entries:
            raise StorageError(f"{zip_name}: zu viele Dateien ({len(members)}, erlaubt sind {max_entries}).")
        # Schutz vor "ZIP-Bomben": die ausgepackte Größe wird vorher und beim Auspacken geprüft.
        if sum(i.file_size for i in members) > max_bytes * 4:
            raise StorageError(f"{zip_name}: ausgepackt zu groß.")
        for info in members:
            ext = os.path.splitext(info.filename)[1].lower()
            stored = f"{uuid.uuid4().hex}{ext}"
            try:
                with z.open(info) as src:
                    size, sha = _copy_limited(src, folder / stored, max_bytes)
            except NotImplementedError:
                (folder / stored).unlink(missing_ok=True)
                raise StorageError(f"{zip_name}: {info.filename} nutzt eine Kompression, die nicht unterstützt wird. "
                                   "Bitte die ZIP neu packen (normales Deflate).")
            except StorageError:
                (folder / stored).unlink(missing_ok=True)
                raise
            # Der Ordner in der ZIP bleibt im Anzeigenamen erhalten, damit man Teile zuordnen kann.
            shown = "/".join(clean_name(p) for p in info.filename.replace("\\", "/").split("/") if p.strip(" ."))
            yield _process(folder, shown[-200:] or clean_name(info.filename), stored, ext, size, sha)


def _process(folder: Path, original: str, stored: str, ext: str, size: int, sha: str) -> StoredFile:
    f = StoredFile(kind="image" if ext in IMAGE_EXT else "mesh", original_name=original, stored_name=stored,
                   ext=ext, bytes=size, sha1=sha)
    if f.kind == "image":
        return f
    path = folder / stored
    try:
        stl = path
        if ext == ".3mf":
            view = folder / (Path(stored).stem + ".view.stl")
            convert_3mf(path, view)
            f.view_name, stl = view.name, view
        elif ext == ".stl":
            if size < 84:
                raise StorageError("STL-Datei ist zu klein, um gültig zu sein.")
            true = stl_true_count(path)
            if true:
                view = folder / (Path(stored).stem + ".view.stl")
                repair_stl(path, view, true)
                f.view_name, stl = view.name, view
            elif stl_is_text(path):
                view = folder / (Path(stored).stem + ".view.stl")
                text_stl_to_binary(path, view)
                f.view_name, stl = view.name, view
            elif (size - 84) % 50:
                raise StorageError("keine gültige STL (Größe passt nicht zur Dreieckszahl), vielleicht beschädigt")
        if ext == ".obj":
            f.tris, (f.dx, f.dy, f.dz) = obj_stats(path)
        else:
            f.tris, (f.dx, f.dy, f.dz), f.volume = stl_stats(stl)
    except Exception as ex:  # Datei trotzdem behalten: Download geht, nur die Vorschau nicht
        f.error = f"Konnte nicht gelesen werden: {ex}"[:300]
    return f


def stl_stats(path: Path) -> tuple[int, tuple[float, float, float], float | None]:
    """Dreiecke, Maße (mm) und Volumen (mm³) einer Binär-STL. Das Volumen stimmt nur für geschlossene Netze."""
    n = (os.path.getsize(path) - 84) // 50
    if n <= 0:
        raise StorageError("STL enthält keine Dreiecke.")
    rec = np.memmap(path, dtype=STL_RECORD, mode="r", offset=84, shape=(n,))
    lo, hi, vol = np.full(3, np.inf), np.full(3, -np.inf), 0.0
    step = 1 << 21
    for i in range(0, n, step):
        v = np.asarray(rec["v"][i:i + step], np.float64)
        v = v[np.isfinite(v).all(axis=(1, 2))]
        if not len(v):
            continue
        lo, hi = np.minimum(lo, v.min((0, 1))), np.maximum(hi, v.max((0, 1)))
        vol += float(np.einsum("ij,ij->i", v[:, 0], np.cross(v[:, 1], v[:, 2])).sum()) / 6
    del rec
    if not np.isfinite(lo).all():
        raise StorageError("STL enthält keine gültigen Punkte.")
    size = tuple(round(float(x), 2) for x in hi - lo)
    return int(n), size, round(abs(vol), 1) or None


def obj_stats(path: Path) -> tuple[int, tuple[float, float, float]]:
    """Dreiecke (ungefähr: Flächen mit mehr Ecken zählen mehrfach) und Maße einer OBJ-Datei."""
    lo, hi, tris = np.full(3, np.inf), np.full(3, -np.inf), 0
    pts = []
    with open(path, "rb") as f:
        for line in f:
            if line.startswith(b"v "):
                p = line.split()[1:4]
                if len(p) == 3:
                    pts.append(p)
                if len(pts) >= 200_000:
                    a = np.array(pts, dtype=np.float64)
                    lo, hi = np.minimum(lo, a.min(0)), np.maximum(hi, a.max(0))
                    pts = []
            elif line.startswith(b"f "):
                tris += max(1, len(line.split()) - 3)
    if pts:
        a = np.array(pts, dtype=np.float64)
        lo, hi = np.minimum(lo, a.min(0)), np.maximum(hi, a.max(0))
    if not np.isfinite(lo).all():
        raise StorageError("OBJ enthält keine Punkte.")
    # OBJ ist meist Y-oben; der Viewer dreht es, deshalb hier Höhe = Y
    d = hi - lo
    return tris, (round(float(d[0]), 2), round(float(d[2]), 2), round(float(d[1]), 2))


def delete_files(folder: Path, *names: str | None) -> None:
    for n in names:
        if n:
            (folder / Path(n).name).unlink(missing_ok=True)


def delete_model_dir(models_root: Path, model_id: int) -> None:
    shutil.rmtree(model_dir(models_root, model_id), ignore_errors=True)


def save_thumbnail(folder: Path, data: bytes, content_type: str, old: str | None, max_bytes: int) -> str:
    ext = THUMB_TYPES.get((content_type or "").split(";")[0].strip())
    if not ext:
        raise StorageError("Vorschaubild muss PNG, WebP oder JPEG sein.")
    if len(data) > max_bytes:
        raise StorageError("Vorschaubild ist zu groß.")
    magic = {".png": b"\x89PNG", ".jpg": b"\xff\xd8", ".webp": b"RIFF"}[ext]
    if not data.startswith(magic):
        raise StorageError("Der Inhalt passt nicht zum Bildtyp.")
    folder.mkdir(parents=True, exist_ok=True)
    name = f"thumb-{uuid.uuid4().hex[:8]}{ext}"   # neuer Name: der Browser lädt das neue Bild sofort
    (folder / name).write_bytes(data)
    delete_files(folder, old)
    return name
