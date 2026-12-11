"""Datenbank: SQLite mit einfachen, nummerierten Migrationen.

Jede Migration ist ein SQL-Block in `MIGRATIONS`. Die Nummer der zuletzt ausgeführten Migration steht in
`PRAGMA user_version`. Beim Start führt `migrate()` alle neueren Blöcke der Reihe nach aus.

Wichtig für die Weiterentwicklung:
  * Bestehende Migrationen nie ändern, sobald sie irgendwo gelaufen sind. Für Änderungen immer einen
    neuen Block hinten anhängen (z. B. `ALTER TABLE ... ADD COLUMN ...`).
  * Details und das Datenmodell: docs/04-datenbank.md
"""
from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Iterator

from fastapi import Request

MIGRATIONS: list[str] = [
    # 1: Benutzer und Sessions
    """
    CREATE TABLE users(
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      email TEXT,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      password_hash TEXT,              -- wird von deiner Auth-Implementierung gefüllt (siehe auth.py)
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at REAL NOT NULL,
      last_login_at REAL
    );
    CREATE TABLE sessions(
      token_hash TEXT PRIMARY KEY,     -- SHA-256 des Cookie-Werts; der Wert selbst wird nie gespeichert
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at REAL NOT NULL,
      expires_at REAL NOT NULL,
      last_seen_at REAL NOT NULL,
      user_agent TEXT
    );
    CREATE INDEX i_sessions_user ON sessions(user_id);
    CREATE TABLE settings(k TEXT PRIMARY KEY, v TEXT);
    """,
    # 2: 3D-Modelle und ihre Dateien
    """
    CREATE TABLE models(
      id INTEGER PRIMARY KEY,
      owner_id INTEGER NOT NULL REFERENCES users(id),
      title TEXT NOT NULL,
      description TEXT,
      faction TEXT,
      category TEXT,
      scale TEXT,
      tags TEXT,
      thumbnail TEXT,                  -- Dateiname des Vorschaubilds im Modellordner
      created_at REAL NOT NULL,
      updated_at REAL NOT NULL,
      search TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX i_models_owner ON models(owner_id);
    CREATE TABLE model_files(
      id INTEGER PRIMARY KEY,
      model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('mesh', 'image')),
      original_name TEXT NOT NULL,     -- Name, wie er hochgeladen wurde (nur zur Anzeige und zum Download)
      stored_name TEXT NOT NULL,       -- zufälliger Name auf der Festplatte
      view_name TEXT,                  -- für den Browser umgewandelte Datei (z. B. 3MF -> STL), sonst NULL
      ext TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      sha1 TEXT,
      tris INTEGER, dx REAL, dy REAL, dz REAL, volume REAL,
      error TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      created_at REAL NOT NULL
    );
    CREATE INDEX i_model_files_model ON model_files(model_id);
    """,
    # 3: Wunschlisten, Preisverlauf und Läufe der Preisprüfung
    """
    CREATE TABLE wishlist_items(
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ext_id TEXT,                     -- "id" aus einer importierten wunschliste.json
      name TEXT NOT NULL,
      shop TEXT,
      url TEXT,
      price REAL,
      currency TEXT NOT NULL DEFAULT 'EUR',
      compare_price REAL,              -- Streichpreis des Shops, falls vorhanden
      previous_price REAL,             -- Preis vor der letzten Änderung
      price_changed_at REAL,
      category TEXT NOT NULL DEFAULT 'other',
      faction TEXT,
      description TEXT,
      note TEXT,
      availability TEXT,
      stock TEXT NOT NULL DEFAULT 'unknown' CHECK (stock IN ('in', 'out', 'late', 'unknown')),
      bought INTEGER NOT NULL DEFAULT 0,
      added_at TEXT,
      checked_at REAL,
      check_status TEXT,               -- ok | skipped | error
      check_message TEXT,
      created_at REAL NOT NULL,
      updated_at REAL NOT NULL
    );
    CREATE INDEX i_wishlist_user ON wishlist_items(user_id);
    CREATE TABLE price_history(
      id INTEGER PRIMARY KEY,
      item_id INTEGER NOT NULL REFERENCES wishlist_items(id) ON DELETE CASCADE,
      checked_at REAL NOT NULL,
      price REAL,
      currency TEXT,
      stock TEXT
    );
    CREATE INDEX i_history_item ON price_history(item_id);
    CREATE TABLE price_runs(
      id INTEGER PRIMARY KEY,
      started_at REAL NOT NULL,
      finished_at REAL,
      trigger TEXT NOT NULL,           -- auto | manual (alle) | cli | user (eine Liste) | item (ein Eintrag)
      started_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      checked INTEGER NOT NULL DEFAULT 0,
      changed INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0,
      errors INTEGER NOT NULL DEFAULT 0,
      log TEXT
    );
    """,
]


def connect(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    # check_same_thread=False: FastAPI kann Abhängigkeit und Endpunkt in verschiedenen Threads ausführen.
    db = sqlite3.connect(path, timeout=30, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    return db


def migrate(db: sqlite3.Connection) -> int:
    """Bringt die Datenbank auf den neuesten Stand. Gibt die Versionsnummer zurück."""
    version = db.execute("PRAGMA user_version").fetchone()[0]
    for number, sql in enumerate(MIGRATIONS, start=1):
        if number <= version:
            continue
        try:  # eine Migration läuft ganz oder gar nicht
            db.executescript("BEGIN;" + sql + f";PRAGMA user_version={number};COMMIT;")
        except Exception:
            if db.in_transaction:
                db.execute("ROLLBACK")
            raise
        version = number
    return version


def init_db(path: Path) -> None:
    db = connect(path)
    try:
        migrate(db)
    finally:
        db.close()


def get_db(request: Request) -> Iterator[sqlite3.Connection]:
    """FastAPI-Abhängigkeit: eine Verbindung pro Anfrage, wird danach geschlossen."""
    db = connect(request.app.state.settings.db_path)
    try:
        yield db
    finally:
        db.close()


def rows(cur) -> list[dict]:
    return [dict(r) for r in cur.fetchall()]


def now() -> float:
    return time.time()


def get_setting(db: sqlite3.Connection, key: str, default=None):
    r = db.execute("SELECT v FROM settings WHERE k=?", (key,)).fetchone()
    return r[0] if r else default


def set_setting(db: sqlite3.Connection, key: str, value: str) -> None:
    db.execute("INSERT OR REPLACE INTO settings(k, v) VALUES(?, ?)", (key, value))
    db.commit()
