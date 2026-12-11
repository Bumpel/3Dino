"""Gemeinsame Hilfen für die Tests. Jeder Test bekommt eine eigene, leere Datenbank in einem Temp-Ordner.

Ausführen (im Ordner web/):  python -m pytest
"""
import struct
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from threedino_web.app import create_app  # noqa: E402
from threedino_web.config import load_settings  # noqa: E402


@pytest.fixture
def settings(tmp_path):
    return load_settings(env={}, data_dir=tmp_path / "data", price_check_hours=0, price_check_delay_s=0)


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings, start_scheduler=False)) as c:
        yield c


@pytest.fixture
def admin(client):
    """Ein angemeldeter Admin (Modus dev)."""
    r = client.post("/api/auth/setup", json={"username": "admin", "display_name": "Admin"})
    assert r.status_code == 200, r.text
    return client


def login_as(client, username):
    client.post("/api/auth/logout")
    r = client.post("/api/auth/login", json={"username": username})
    assert r.status_code == 200, r.text
    return client


def make_stl(tris=None) -> bytes:
    """Binäre STL eines Tetraeders (10 mm Kanten), Volumen 166,7 mm³."""
    tris = tris or [((0, 0, 0), (0, 10, 0), (10, 0, 0)), ((0, 0, 0), (0, 0, 10), (0, 10, 0)),
                    ((0, 0, 0), (10, 0, 0), (0, 0, 10)), ((10, 0, 0), (0, 10, 0), (0, 0, 10))]
    b = bytearray(80) + struct.pack("<I", len(tris))
    for t in tris:
        b += struct.pack("<3f", 0, 0, 0) + b"".join(struct.pack("<3f", *v) for v in t) + b"\0\0"
    return bytes(b)
