# 8. API-Referenz

Alle Endpunkte sprechen JSON (außer Datei-Uploads und -Downloads). Im laufenden Server gibt es eine automatisch
erzeugte, ausprobierbare Übersicht unter **http://localhost:8792/api/docs** (Swagger UI; man muss im selben
Browser angemeldet sein, damit „Try it out“ das Cookie mitschickt).

**Zugriff**: *offen* = ohne Anmeldung, *angemeldet* = gültige Session nötig (sonst 401), *Admin* = Rolle admin (sonst 403).

**Fehler** kommen immer als `{"detail": "Text"}`:

| Code | Bedeutung |
|---|---|
| 400 | ungültige Eingabe (z. B. Benutzername vergeben, falscher Dateityp) |
| 401 | nicht angemeldet / Login falsch |
| 403 | keine Berechtigung, oder Anfrage von fremder Seite |
| 404 | gibt es nicht |
| 409 | Preisprüfung läuft schon |
| 422 | Anfrage hat die falsche Form (fehlende Felder, falscher Typ) – von FastAPI |
| 501 | noch nicht implementiert (Passwörter, siehe [05](05-benutzer-und-auth.md)) |

## Anmeldung `/api/auth`

| Methode | Pfad | Zugriff | Beschreibung |
|---|---|---|---|
| GET | `/api/auth/state` | offen | `{auth_mode, has_users, user}` – womit die Oberfläche startet |
| GET | `/api/auth/dev-users` | offen, nur Modus dev | Namen für die Auswahl auf der Login-Seite |
| POST | `/api/auth/setup` | offen, nur dev und ohne Benutzer | `{username, display_name}` → erster Admin, angemeldet |
| POST | `/api/auth/login` | offen | `{username, password}` → setzt Cookie `threedino_session` |
| POST | `/api/auth/logout` | offen | beendet die Session |
| POST | `/api/auth/password` | angemeldet | `{old_password, new_password}` (501 bis implementiert) |

## Benutzer

| Methode | Pfad | Zugriff | Beschreibung |
|---|---|---|---|
| GET | `/api/users` | angemeldet | alle aktiven Mitglieder mit Anzahl Modelle und offene Wünsche |
| GET | `/api/users/me` | angemeldet | eigenes Profil |
| PATCH | `/api/users/me` | angemeldet | `{display_name?, email?}` |
| GET | `/api/admin/users` | Admin | alle, auch deaktivierte |
| POST | `/api/admin/users` | Admin | `{username, display_name?, email?, role?}` |
| PATCH | `/api/admin/users/{id}` | Admin | `{display_name?, email?, role?, is_active?}` |

## Modelle und Dateien

| Methode | Pfad | Zugriff | Beschreibung |
|---|---|---|---|
| GET | `/api/models` | angemeldet | Liste. Parameter: `q, faction, category, owner, sort (new\|old\|name\|updated), limit (≤200), offset`. Antwort `{total, items}` |
| GET | `/api/models/facets` | angemeldet | Werte für die Filter mit Anzahl |
| GET | `/api/models/{id}` | angemeldet | Details inkl. `files` und `can_edit` |
| POST | `/api/models` | angemeldet | **multipart**: `title`, `description, faction, category, scale, tags`, `files` (mehrfach). Antwort `{id, files, errors}` |
| PATCH | `/api/models/{id}` | Besitzer/Admin | Angaben ändern |
| DELETE | `/api/models/{id}` | Besitzer/Admin | Modell mit allen Dateien löschen |
| POST | `/api/models/{id}/files` | Besitzer/Admin | weitere Dateien (multipart `files`) |
| DELETE | `/api/models/{id}/files/{file_id}` | Besitzer/Admin | eine Datei löschen |
| PUT | `/api/models/{id}/thumbnail` | Besitzer/Admin | Rohdaten PNG/WebP/JPEG, `Content-Type` passend |
| GET | `/api/models/{id}/thumbnail/{name}` | angemeldet | Vorschaubild (lange cachebar, Name ändert sich bei neuem Bild) |
| GET | `/api/files/{id}/view` | angemeldet | Datei für den Viewer; Header `X-Mesh-Format: .stl\|.obj` |
| GET | `/api/files/{id}/download` | angemeldet | Originaldatei mit Originalnamen |

Beispiel Upload mit `curl` (Cookie vorher aus dem Browser oder per Login holen):

```bash
curl -b "threedino_session=…" -F title="Raptor" -F faction="Night Lords" \
     -F files=@raptor_body.stl -F files=@raptor_head.stl http://localhost:8792/api/models
```

## Wunschliste und Preise

| Methode | Pfad | Zugriff | Beschreibung |
|---|---|---|---|
| GET | `/api/wishlists/{user_id\|me}` | angemeldet | `{owner, is_mine, items, totals, last_run}` |
| POST | `/api/wishlist/items` | angemeldet | neuer Eintrag in der eigenen Liste |
| PATCH | `/api/wishlist/items/{id}` | Besitzer | ändern (auch `bought`) |
| DELETE | `/api/wishlist/items/{id}` | Besitzer | löschen |
| GET | `/api/wishlist/items/{id}/history` | angemeldet | Preisverlauf |
| POST | `/api/wishlist/items/{id}/check` | Besitzer | sofort prüfen, Antwort mit Protokoll |
| POST | `/api/wishlist/check` | angemeldet | eigene Liste im Hintergrund prüfen |
| POST | `/api/wishlist/lookup` | angemeldet | `{url}` → `{ok, name, price, currency, stock, shop, adapter, message}` |
| POST | `/api/wishlist/import` | angemeldet | `{items: [...], replace: false}` → `{added, updated, errors}` |
| GET | `/api/wishlist/export` | angemeldet | eigene Liste als JSON-Datei |
| GET | `/api/prices/status` | angemeldet | `{running, done, total, next_run_at, interval_hours, last_run}` |
| GET | `/api/admin/price-runs` | Admin | letzte 50 Läufe |
| GET | `/api/admin/price-runs/{id}` | Admin | ein Lauf mit Protokoll |
| POST | `/api/admin/price-check` | Admin | alle Listen jetzt prüfen (Hintergrund) |

Felder eines Wunsches: `name, shop, url, price, currency, compare_price, category, faction, description, note,
availability, stock, bought`. Zusätzlich in Antworten: `price_eur` (umgerechnet), `previous_price`,
`price_changed_at`, `checked_at`, `check_status`, `check_message`, `auto_check`.
