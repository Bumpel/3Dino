# 4. Datenbank

SQLite-Datei: `web/data/3dino-web.db` (bzw. `<data_dir>/3dino-web.db`). Ansehen geht z. B. mit
[DB Browser for SQLite](https://sqlitebrowser.org/) – am besten bei gestopptem Server oder nur lesend.

## Tabellen

```
users ─┬─< sessions
       ├─< models ──< model_files
       ├─< wishlist_items ──< price_history
       └─< price_runs (started_by)
settings  (Schlüssel/Wert, z. B. ecb_rates)
```

### users
| Spalte | Typ | Bedeutung |
|---|---|---|
| id | INTEGER PK | |
| username | TEXT UNIQUE, ohne Groß-/Kleinschreibung | Login-Name, `a-z 0-9 . _ -`, 3–32 Zeichen |
| display_name | TEXT | Anzeigename |
| email | TEXT NULL | optional |
| role | `admin` \| `member` | |
| password_hash | TEXT NULL | **für deine Auth-Implementierung**, bisher immer leer |
| is_active | 0/1 | deaktivierte Benutzer können sich nicht anmelden |
| created_at, last_login_at | REAL | Unix-Zeit in Sekunden |

### sessions
| Spalte | Bedeutung |
|---|---|
| token_hash | SHA-256 des Cookie-Werts. Wer die Datenbank liest, kann damit keine Session übernehmen. |
| user_id | → users, wird beim Löschen des Benutzers mitgelöscht |
| created_at, expires_at, last_seen_at | Unix-Zeit |
| user_agent | Browser, nur zur Info |

### models
| Spalte | Bedeutung |
|---|---|
| owner_id | wer hochgeladen hat |
| title, description, faction, category, scale, tags | Angaben (Tags durch Komma getrennt) |
| thumbnail | Dateiname des Vorschaubilds im Modellordner |
| search | Suchtext (alle Angaben, Dateinamen, Uploader), klein geschrieben. Wird in `models3d.refresh_search()` gepflegt. |

### model_files
| Spalte | Bedeutung |
|---|---|
| model_id | → models (löschen kaskadiert) |
| kind | `mesh` oder `image` |
| original_name | Name aus dem Upload (bei ZIPs mit Ordner), nur Anzeige |
| stored_name | zufälliger Name auf der Platte |
| view_name | umgewandelte STL für den Viewer oder NULL |
| ext, bytes, sha1 | |
| tris, dx, dy, dz, volume | Dreiecke, Maße in mm, Volumen in mm³ |
| error | Text, wenn die Datei nicht gelesen werden konnte (Download geht trotzdem) |

### wishlist_items
Die Felder entsprechen der alten `wunschliste.json` (in Klammern der alte Name):

| Spalte | Bedeutung |
|---|---|
| user_id | Besitzer |
| ext_id (`id`) | ID aus dem Import, damit ein zweiter Import aktualisiert statt verdoppelt |
| name, shop, url | |
| price, currency (`cur`) | Preis in der Währung des Shops |
| compare_price | Streichpreis |
| previous_price, price_changed_at | gesetzt, wenn die Preisprüfung eine Änderung findet → „▼ günstiger seit …“ |
| category (`cat`) | `kits heads body weapons basing tools other links` (`links` zählt nicht zur Summe) |
| faction, description (`desc`), note | |
| availability (`avail`), stock | Text bzw. `in out late unknown` |
| bought | gekauft-Häkchen |
| added_at (`added`) | Datum `JJJJ-MM-TT` |
| checked_at, check_status, check_message | letzte Prüfung: `ok`, `skipped`, `error` + Text |

### price_history
Ein Eintrag pro Änderung bzw. höchstens einer pro Tag, wenn sich nichts ändert: `item_id, checked_at, price, currency, stock`.

### price_runs
Jeder Prüflauf: `trigger` (`auto`, `manual` = Admin für alle, `cli`, `user` = eigene Liste, `item` = ein Eintrag),
Zähler `checked/changed/skipped/errors` und `log` (Textprotokoll, „*“ = geändert, „!“ = Fehler).
Nur `auto`, `manual` und `cli` setzen den Zeitplan der automatischen Prüfung zurück.

## Migrationen

`db.py` enthält die Liste `MIGRATIONS`. Jeder Eintrag ist ein SQL-Block; die Nummer der zuletzt ausgeführten
steht in `PRAGMA user_version`. Beim Start (und mit `python -m threedino_web db migrate`) laufen alle neuen Blöcke.

**Eine Spalte hinzufügen** – neuen Block **hinten** anhängen, alte Blöcke nie ändern:

```python
MIGRATIONS: list[str] = [
    ...,
    # 4: Farbe für Modelle
    """
    ALTER TABLE models ADD COLUMN paint_scheme TEXT;
    """,
]
```

Dann die Spalte in der Fachlogik benutzen (z. B. `models3d.EDITABLE`) und einen Test schreiben.

## Sichern und Wiederherstellen

Alles Wichtige liegt in `data_dir`: die Datenbank **und** der Ordner `models/`. Zum Sichern:

```bash
# Datenbank im laufenden Betrieb sicher kopieren (WAL-Modus beachtet):
sqlite3 web/data/3dino-web.db ".backup 'backup/3dino-web.db'"
# Modelle:
cp -r web/data/models backup/
```

Oder einfach den Server stoppen und den ganzen Ordner `data/` kopieren. Wiederherstellen = zurückkopieren.
