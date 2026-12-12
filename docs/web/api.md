# API

Alle Antworten sind JSON (außer Dateien). Fehler haben immer dieses Format:

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "Ungültige Eingabe: username mindestens 3 Zeichen", "details": [{ "path": "username", "message": "mindestens 3 Zeichen" }] } }
```

| Status | Codes |
|---|---|
| 400 | `VALIDATION_FAILED`, `BAD_REQUEST`, `UNSUPPORTED_FILE`, `WEAK_PASSWORD`, `WRONG_PASSWORD` |
| 401 | `UNAUTHENTICATED`, `INVALID_CREDENTIALS` |
| 403 | `FORBIDDEN` (keine Rechte oder fremde Seite) |
| 404 | `NOT_FOUND` |
| 409 | `USERNAME_TAKEN`, `LAST_ADMIN`, `PRICE_CHECK_RUNNING` |
| 413 | `FILE_TOO_LARGE` |
| 429 | `TOO_MANY_ATTEMPTS` (Header `Retry-After`) |
| 500 | `INTERNAL` (Details nur im Server-Log) |

Zugriff: **offen**, **A** = angemeldet, **Admin**, **Besitzer** = wer es angelegt hat oder Admin.

## Anmeldung

| | Pfad | Zugriff | |
|---|---|---|---|
| GET | `/api/health` | offen | `{status, db}`; 503 ohne Datenbank |
| POST | `/api/auth/login` | offen | `{username, password}` → Cookie `session` |
| POST | `/api/auth/logout` | A | |
| GET | `/api/auth/me` | A | `{user}` |
| PATCH | `/api/auth/me` | A | `{displayName?, email?}` |
| POST | `/api/auth/password` | A | `{currentPassword, newPassword}`; beendet andere Sessions |

## Benutzer und Gruppe

| | Pfad | Zugriff | |
|---|---|---|---|
| GET | `/api/users` | Admin | alle, auch deaktivierte |
| POST | `/api/users` | Admin | `{username, displayName, email?, role, password}` → 201 |
| PATCH | `/api/users/:id` | Admin | `{displayName?, email?, role?, isActive?}` |
| POST | `/api/users/:id/password` | Admin | `{password}`; beendet alle Sessions des Benutzers |
| GET | `/api/group` | A | aktive Mitglieder mit Anzahl Modelle, Dokumente, offene Wünsche |

## Dokumente

| | Pfad | Zugriff | |
|---|---|---|---|
| GET | `/api/documents?q=` | A | Liste |
| POST | `/api/documents` | A | multipart: `folder`, `title`, `description`, `file` (mehrfach) → 201 |
| GET | `/api/documents/:id` | A | Metadaten mit `canEdit` |
| GET | `/api/documents/:id/file` | A | inline (PDF im Browser) |
| GET | `/api/documents/:id/download` | A | als Anhang |
| PATCH | `/api/documents/:id` | Besitzer | `{title?, folder?, description?}` |
| DELETE | `/api/documents/:id` | Besitzer | Eintrag und Datei |

## Modelle

| | Pfad | Zugriff | |
|---|---|---|---|
| GET | `/api/models?q=&faction=&category=&owner=&sort=&limit=&offset=` | A | `{total, items}`; `faction=(none)` = ohne |
| GET | `/api/models/facets` | A | Fraktionen, Kategorien, Uploader mit Anzahl |
| POST | `/api/models` | A | multipart: `title?` (sonst aus dem Dateinamen), `description`, `faction`, `category`, `scale`, `tags` (Komma), `files` (mehrfach; STL, OBJ, 3MF, PNG/JPG/WebP, ZIP) → `{id, files, warnings}` |
| GET | `/api/models/:id` | A | Details mit Dateien, Maßen, `totalVolumeMl`, `canEdit` |
| PATCH | `/api/models/:id` | Besitzer | Metadaten (`tags` als Liste oder Komma-Text) |
| DELETE | `/api/models/:id` | Besitzer | |
| POST | `/api/models/:id/files` | Besitzer | weitere Dateien (multipart `files`) |
| DELETE | `/api/models/:id/files/:fileId` | Besitzer | |
| PUT | `/api/models/:id/thumbnail` | Besitzer | Body: PNG/JPEG/WebP, max. 3 MB |
| GET | `/api/models/:id/thumbnail` | A | |
| GET | `/api/files/:id[?download=1]` | A | Modell- oder Bilddatei |

## Wunschliste und Preise

| | Pfad | Zugriff | |
|---|---|---|---|
| GET | `/api/wishlists/:userId` (oder `me`) | A | `{owner, isMine, items, totals}` |
| POST | `/api/wishlist/items` | A | neuer Eintrag in der eigenen Liste → 201 |
| PATCH | `/api/wishlist/items/:id` | Besitzer (nur selbst) | Felder ändern, auch `bought` |
| DELETE | `/api/wishlist/items/:id` | Besitzer (nur selbst) | |
| GET | `/api/wishlist/items/:id/history` | A | Preisverlauf |
| POST | `/api/wishlist/items/:id/check` | Besitzer (nur selbst) | sofort prüfen, `{log, item}` |
| POST | `/api/wishlist/check` | A | eigene Liste im Hintergrund → 202 |
| POST | `/api/wishlist/lookup` | A | `{url}` → `{ok, name, price, currency, stock, …}` |
| POST | `/api/wishlist/import` | A | `{items, replace}` → `{added, updated, errors}` |
| GET | `/api/wishlist/export` | A | Datei im alten Format |
| GET | `/api/prices/status` | A | läuft?, Fortschritt, nächster/letzter Lauf |
| GET | `/api/admin/price-runs[/:id]` | Admin | Läufe, mit Protokoll |
| POST | `/api/admin/price-check` | Admin | alle Listen jetzt prüfen → 202 |
