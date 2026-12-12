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
| GET | `/api/models?<Filter>&sort=&limit=&offset=` | A | Kits `{total, items}`; Filter siehe unten; `sort` = new, old, name, updated, parts, size |
| GET | `/api/models/facets` | A | alle Facetten mit Anzahl (Fraktion, Kategorie, Maßstab, Ordner, Teil, Supports, Base, meine Markierungen, geprüft …) und Summen |
| POST | `/api/models` | A | multipart: `title?` (sonst aus dem Dateinamen), `description`, `faction`, `category`, `scale`, `tags` (Komma), `unit`, `utype`, `era`, `armour`, `files` (mehrfach; STL, OBJ, 3MF, LYS, CHITUBOX, CTB, BLEND, Bilder, ZIP/RAR/7z) → `{id, files, warnings}`. Auswertung läuft danach im Hintergrund |
| GET | `/api/models/:id` | A | Details mit allen Teilen, `gaps` (Lückenprüfung), `copies` (gleiche Kits), `canEdit` |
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

**Filter** (Kits und Teile): `q`, `faction`, `category`, `scale`, `folder`, `utype`, `era`, `armour`, `part`, `base`,
`support` (presupported, unsupported, `(unknown)`), `mine` (favourite, printed, painted, printed_unpainted, unprinted),
`checked` (checked, unchecked, uncertain, flagged), `owner`. `(none)` filtert auf leer.

## Teile (Katalog)

| | Pfad | Zugriff | |
|---|---|---|---|
| GET | `/api/parts?<Filter>&kind=&model=&copies=1&printable=1&sort=` | A | `{total, items: PartSummary[]}`; `sort` = name, size, new, tris, volume |
| GET | `/api/parts/ids?<Filter>` | A | nur IDs (z. B. „Alle zur Druckliste“) |
| GET | `/api/parts/:id` | A | Details: gleiche Datei, gleicher Name, Fassungen, Log, Fotos, Rezept |
| PATCH | `/api/parts/:id` | Besitzer | `title`, `part`, `support`, `tags`, `checked`; gilt dann als „von Hand“ |
| POST | `/api/parts/:id/reset` | Besitzer | zurück zur automatischen Erkennung |
| POST | `/api/parts/:id/reprocess` | Besitzer | Auswertung wiederholen |
| PUT | `/api/marks` | A | `{fileId, favourite?, printed?, painted?, qty?, note?}` → eigene Markierung |
| POST/DELETE | `/api/parts/:id/flag` | A | Meldung „Label falsch?“ `{note, suggestedPart}` |
| GET | `/api/flags?status=open\|all` | Admin | Meldungen |
| POST | `/api/flags/:id/apply\|dismiss` | Admin | Vorschlag übernehmen oder verwerfen |
| PUT | `/api/scale` | Besitzer | `{items: [{fileId, factor}]}` eigene Größe (1 = Datei stimmt) |
| GET | `/api/renders/:sha256/thumb.png\|sheet.png\|view.stl` | A | Vorschau, 6 Ansichten (768 × 512), STL aus Slicer-Datei |
| GET | `/api/parts/:id/stl?lite=0\|50000\|100000\|200000\|400000` | A | STL (Z oben, wie beim Export), optional vereinfacht |
| GET | `/api/parts/:id/pieces` | A | Stück-Nummer je Dreieck (Uint16), Header `X-Pieces` |
| GET | `/api/parts/:id/sockets` | A | Verbindungsflächen `{c, n, r}` fürs Andocken |
| GET | `/api/parts/:id/similar?limit=` | A | ähnlich aussehende Teile mit `score` |

## Werkstatt (je Benutzer)

| | Pfad | |
|---|---|---|
| GET/POST/DELETE | `/api/printlist` | Druckliste; POST `{fileIds}`, DELETE leert |
| POST | `/api/printlist/remove` | `{fileIds}` |
| GET/POST | `/api/lists` | Listen; POST `{id?, name, kind: selection\|kitbash\|squad, items: [{fileId, …}], extra?, thumbnail?}` |
| GET/PATCH/DELETE | `/api/lists/:id` | Liste laden, umbenennen `{name}`, löschen |
| GET | `/api/lists/:id/thumbnail` | Vorschaubild (Kitbash) |
| GET/POST | `/api/log[?open=1]` | Druck-Log; POST `{fileIds, date?, result: ok\|failed, resin, settings, note}` |
| POST/DELETE | `/api/log/:id/fixed`, `/api/log/:id` | Fehldruck erledigt, Eintrag löschen |
| GET | `/api/photos[?mine=1]` | Galerie |
| POST | `/api/parts/:id/photos` | Foto als Body (image/jpeg, png, webp; max. 8 MB) |
| GET/DELETE | `/api/photos/:id` | |
| GET/POST, PUT/DELETE | `/api/recipes`, `/api/recipes/:id` | Farbrezepte |
| PUT | `/api/recipe-links` | `{fileId, recipeId \| null}` |
| GET/POST, PUT/DELETE | `/api/rosters`, `/api/rosters/:id` | Armeelisten (Status je Einheit kommt mit) |
| GET/POST/DELETE | `/api/wanted`, `/api/wanted/:id` | Gesucht |
| GET | `/api/wanted/badge` | Anzahl neuer Treffer |
| POST | `/api/wanted/seen` | gesehen |
| GET | `/api/army` | gedruckt/bemalt je Fraktion |
| GET/PUT | `/api/settings/:key` | eigene Einstellungen (Plattenplaner, Vergleich, `assembly:<kitId>`) |

## Baukasten und Exporte

| | Pfad | |
|---|---|---|
| GET | `/api/builder/random?part=&faction=` | zufälliges Teil |
| GET | `/api/builder/suggest?part=&other=&body=&legs=` | passende Teile mit Begründung `why` |
| GET | `/api/builder/squad-pool?models=1,2` | Teile für den Squad-Bauer |
| POST | `/api/export/print` | `{fileIds, name, fixScale}` → ZIP mit `print_job.txt` |
| POST | `/api/export/kitbash` | `{name, parts: [{fileId, slot, matrix[16]}]}` → ZIP mit Einzelteilen und `assembled.stl` |
| POST | `/api/export/squad` | `{name, fixScale, members: [{label, fileIds, counts?}]}` → ZIP, ein Ordner je Mitglied (auch Plattenplaner) |

## Verwaltung

| | Pfad | |
|---|---|---|
| GET | `/api/admin/library` | Status des Bibliotheks-Imports |
| POST | `/api/admin/library/scan` | Import starten (läuft im Hintergrund) |
| POST | `/api/admin/desktop-import` | multipart `file`: `catalog.db` oder ZIP des `data`-Ordners |
| POST | `/api/admin/process` | offene Auswertungen anstoßen |
