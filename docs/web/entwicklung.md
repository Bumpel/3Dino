# Entwickeln

## Ohne Docker für Backend und Frontend (schnelles Neuladen)

Nur die Datenbank läuft in Docker:

```bash
nvm use            # bzw. fnm use: Node-Version aus .nvmrc (24)
npm install        # einmal im Hauptordner, für alle Workspaces
docker compose -f compose.dev.yaml up -d
cp backend/.env.example backend/.env
npm run db:migrate -w @3dino/backend
npm run cli -- user:create admin --name Admin --admin
```

In zwei Terminals:

```bash
npm run dev:backend    # http://localhost:3000, startet bei Änderungen neu
npm run dev:frontend   # http://localhost:5173, leitet /api an das Backend weiter
```

## Prüfen

```bash
npm run lint        # Biome: Formatierung und Regeln (npm run format korrigiert automatisch)
npm run typecheck   # TypeScript in allen Workspaces
npm test            # Vitest: shared, backend (gegen die Test-Datenbank dino_test), frontend
```

Die Backend-Tests legen die Datenbank `dino_test` selbst an (`backend/tests/global-setup.ts`) und leeren vor jedem Test
alle Tabellen. Netzwerk zu Shops wird durch `FakeHttp` ersetzt; die Tests laufen offline.

## Datenbank ändern

1. `backend/src/db/schema.ts` anpassen
2. `npm run db:generate -w @3dino/backend` erzeugt eine neue SQL-Datei in `backend/drizzle/` (ansehen und verstehen!)
3. `npm run db:migrate -w @3dino/backend` wendet sie an (in Docker passiert das beim Start des Backends)

Fertige Migrationen werden nie nachträglich geändert.

## Struktur

```
package.json            npm-Workspaces, gemeinsame Skripte
biome.json              Lint/Format für alles
tsconfig.base.json      gemeinsame TypeScript-Regeln (Node 24 Type Stripping)
compose.yaml            alles in Docker
compose.dev.yaml        nur die Datenbank zum Entwickeln
scripts/                backup.sh, restore.sh
shared/src/             Zod-Schemas und Typen für Backend UND Frontend, Text-Hilfen (parsePrice …),
                        Katalog/Werkstatt-Typen, Plattenplaner (planner.ts), Drucker und Referenz-Minis
backend/
  src/server.ts         Start: Konfiguration, Datenbank, Speicher, App
  src/app.ts            buildApp(): Plugins, CSRF-Prüfung, Fehlerformat, Routen
  src/config.ts         Umgebungsvariablen
  src/errors.ts         AppError & Co. -> HTTP-Status + Code
  src/db/               schema.ts, client.ts, migrate.ts
  src/auth/             password.ts (Argon2id), sessions.ts, throttle.ts, plugin.ts (requireUser/requireAdmin)
  src/storage/          FileStorage-Schnittstelle, LocalFileStorage, Dateityp-Erkennung
  src/mesh/             STL-/OBJ-Auswertung (Streams), ZIP/RAR/7z, Dreiecke lesen (STL/OBJ/3MF/Slicer),
                        Renderer, Topologie, Vereinfachen, Andockflächen, Worker-Pool
  src/services/         Fachlogik: users, documents, models, wishlist, catalog, intake, processing,
                        tags, scalefix, hobby, builder, exporter, library, desktop
  src/prices/           Shop-Adapter, EZB-Kurse, Prüflauf + Zeitplan, page-scraper
  src/routes/           dünne HTTP-Schicht je Bereich
  src/cli.ts            Kommandozeile
  drizzle/              Migrationen (SQL)
  tests/                Vitest + app.inject()
frontend/
  src/main.tsx          Provider (Mantine, TanStack Query, Modals, Notifications)
  src/App.tsx           Routen
  src/api/              client.ts (fetch/Upload/Download, Fehler), queries.ts + werkstatt.ts (alle Hooks)
  src/auth/             RequireAuth, RequireAdmin
  src/components/       Layout, ModelViewer (React Three Fiber), Dialoge, catalog/ (Kacheln, Filter,
                        Druckliste), builder/ (Teile-Auswahl), admin/
  src/tools/            three.js-Werkzeuge als Klassen: kitbash/, assembly/; squad/ (reine Logik)
  src/lib/              Format, Rückgängig (undo.ts), Foto verkleinern, Referenz-Minis
  src/pages/            eine Datei pro Seite
  nginx.conf            Auslieferung in Docker
```
