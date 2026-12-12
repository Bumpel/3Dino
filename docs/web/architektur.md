# Architektur und Entscheidungen

## Schichten im Backend

1. **Routen** (`src/routes/*`): HTTP rein, JSON raus. Validierung über Zod-Schemas aus `@3dino/shared`
   (`fastify-type-provider-zod`), Rechte über `onRequest: app.requireUser` bzw. `requireAdmin`. Keine Geschäftslogik.
2. **Services** (`src/services/*`, `src/prices/*`): reine Funktionen/Klassen, bekommen `db` und `storage` übergeben.
   Fehler sind `AppError`-Unterklassen (`NotFoundError`, `ForbiddenError` …).
3. **Datenbank** (`src/db/*`): Drizzle-Schema und Migrationen.

`buildApp({ config, db, storage, httpGet })` bekommt alles von außen. Dadurch können Tests eine Test-Datenbank,
einen Temp-Ordner und ein gefälschtes Internet einsetzen, ohne Code zu ändern (Dependency Injection ohne Framework).

Die Funktionen aus der Desktop-App (Auswertung im Hintergrund, Erkennung, Werkzeuge, Import) sind in
[werkstatt.md](werkstatt.md) beschrieben.

## Was gehört in `shared/`?

Nur Zod-Schemas, daraus abgeleitete Typen, Konstanten (Kategorien, Rollen) und reine Funktionen (`parsePrice`,
`titleFromFilename`). Nichts mit Node (`fs`) oder Browser (`window`). Ändert sich ein Feld, meckert TypeScript im
Backend **und** im Frontend.

## Rollen

| | `user` | `admin` |
|---|:-:|:-:|
| Modelle/Dokumente ansehen, herunterladen, hochladen | ✓ | ✓ |
| eigene bearbeiten/löschen | ✓ | ✓ |
| fremde bearbeiten/löschen | | ✓ |
| eigene Wunschliste, alle Listen ansehen | ✓ | ✓ |
| Benutzer verwalten, Passwörter zurücksetzen | | ✓ |
| Preisprüfung für alle starten, Protokolle | | ✓ |

Es bleibt immer ein aktiver Admin (`LAST_ADMIN`). Benutzer werden deaktiviert, nicht gelöscht.

## Sicherheit

| Angriff | Gegenmaßnahme | Wo |
|---|---|---|
| Passwort-Datenbank gestohlen | Argon2id mit Salt (OWASP-Parameter) | `auth/password.ts` |
| Session-Tabelle gestohlen | nur SHA-256 des Tokens gespeichert | `auth/sessions.ts` |
| Passwort raten | 5 Fehlversuche je IP und je Benutzername → 15 min Sperre (429) | `auth/throttle.ts` |
| Benutzernamen ausspähen | gleiche Meldung und gleiche Rechenzeit (Dummy-Hash) | `routes/auth.ts` |
| Cookie per Skript stehlen (XSS) | `HttpOnly`; React escaped alle Texte; CSP in nginx | `routes/auth.ts`, `frontend/nginx.conf` |
| Anfragen von fremden Seiten (CSRF) | `SameSite=Lax` + Origin-Prüfung bei POST/PUT/PATCH/DELETE | `app.ts` |
| Pfade aus Uploads (`../../`) | Originalnamen nie als Pfad; Speicherschlüssel streng geprüft | `storage/*`, `mesh/zip.ts` |
| ZIP-Bomben | Anzahl und ausgepackte Größe werden beim Auspacken gemessen | `mesh/zip.ts` |
| getarnte Dateien (`virus.exe` → `.pdf`) | Typ an den ersten Bytes geprüft | `storage/filetypes.ts` |
| Einbetten in fremde Seiten | `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'` | helmet, nginx |
| Zugriff von außen | Ports nur auf `127.0.0.1`; DB und Backend ohne eigenen Port | `compose.yaml` |

## Stolperfallen, die beim Bauen aufgefallen sind

- **Drizzle und Unterabfragen**: In `select({ … sql\`(select … where ${a.x} = ${b.y})\` })` schreibt Drizzle die Spalten
  **ohne Tabellennamen** (`"id"`), dann vergleicht die Unterabfrage eine Spalte mit sich selbst. Lösung: gruppierte
  Abfragen und in TypeScript zusammenführen (`routes/group.ts`) oder die Unterabfrage als festen SQL-Text schreiben
  (`services/models.ts`). Tests mit **mehreren** Benutzern/Modellen decken das auf.
- **Origin-Prüfung hinter nginx**: nginx muss `Host $http_host` weiterreichen (mit Port), sonst passt `localhost:8080`
  nicht zum Origin. Standard-Ports (80/443) werden beim Vergleich ergänzt.
- **PDF im iframe**: helmet setzt standardmäßig eine Content-Security-Policy mit `object-src 'none'`, die Chromes
  PDF-Betrachter blockiert. Die API setzt deshalb keine CSP; die CSP für die Oberfläche kommt aus nginx.
- **Shopify-Preise**: `/products/x.js` liefert Preise je nach Land/Sprache in anderer Währung **ohne** Währungsangabe.
  `/products/x.json` hat `price_currency` direkt am Preis. Ein Server in Deutschland bekommt meist EUR.
- **STL-Normalen**: Viele Dateien haben Normalen 0 → schwarz. Der Viewer berechnet sie immer neu.
- **Docker-Build mit Workspaces**: Build-Kontext ist der Hauptordner; das Frontend braucht `--include-workspace-root`
  (TypeScript liegt in den Root-devDependencies) und `tsconfig.base.json`.
- **Frontend-Typecheck nur mit `tsc -b`**: `frontend/tsconfig.json` hat `"files": []` und verweist auf
  `tsconfig.app.json`. `tsc -p .` prüft deshalb **nichts** und meldet trotzdem Erfolg. Immer `npm run typecheck`
  (bzw. `tsc -b`) nehmen; `vite dev` prüft gar keine Typen.
- **`useDisclosure` entpacken**: `const [opened, handlers] = useDisclosure()`; `handlers` ist ein Objekt
  (`handlers.toggle`), keine Funktion. Mantine 9: `Collapse` heißt `expanded`, `Grid` hat `gap` statt `gutter`.
- **Undo nur für das, was eine Aktion geändert hat**: Wer beim Rückgängig den ganzen alten Stand zurückschreibt,
  überschreibt Änderungen aus anderen Wegen (z. B. „gedruckt“ aus dem Druck-Log). `undoChange()` setzt nur die
  betroffenen Felder zurück.
- **three.js ist groß** (~1 MB): Die 3D-Seite wird per `lazy()` erst beim Öffnen geladen.
- **Re-Import der Wunschliste**: Fehlt `bought` in der Datei (alte Dateien), bleibt der gekauft-Haken erhalten.

## Preisprüfung

Adapter-Reihenfolge (`prices/adapters.ts`): page-scraper-Auswahl vorhanden → **browser**; Bot-Schutz-Liste → **skip**;
bekannte Shopify-/WooCommerce-Shops; unbekannte URL mit `/products/` → erst Shopify, sonst HTML; sonst **html**
(JSON-LD, Meta-Tags). Gleiche URLs werden pro Lauf nur einmal abgefragt, mit 1,5 s Pause dazwischen. Es läuft immer
nur eine Prüfung (409 `PRICE_CHECK_RUNNING`). Der Zeitplan (croner, jede Minute „fällig?“) rechnet vom letzten
vollständigen Lauf in der Datenbank, ein Neustart verschiebt also nichts. **Deshalb nur eine Backend-Instanz betreiben.**
