# Betrieb mit Docker

Alle Befehle im Hauptordner des Repos, im Terminal.

## Starten, stoppen, Logs

```bash
docker compose up -d --build     # starten (und nach Code-Änderungen neu bauen)
docker compose ps                # Status
docker compose logs -f backend   # Logs ansehen (Strg+C beendet nur das Ansehen)
docker compose down              # stoppen; Daten bleiben in den Volumes
```

**Niemals `docker compose down -v`**, außer du willst wirklich alles löschen: `-v` entfernt die Volumes mit
Datenbank und Dateien.

## Benutzer per Kommandozeile

```bash
docker compose exec backend npm run cli -- user:create anna --name "Anna" [--admin]
docker compose exec backend npm run cli -- user:password anna     # Passwort zurücksetzen
docker compose exec backend npm run cli -- user:list
docker compose exec backend npm run cli -- user:role anna admin
docker compose exec backend npm run cli -- user:deactivate anna
```

Das Passwort wird verdeckt abgefragt. Im Normalfall reicht die Oberfläche (**Verwaltung**).

## Dokumente ordnerweise importieren

Ein Ordner mit Unterordnern (z. B. dein entpacktes `Warhammer40k_Dokumente`) wird übernommen. Aus `1_Regeln` wird
der Ordner „Regeln“, doppelte Dateien werden übersprungen:

```bash
docker compose run --rm -v "/pfad/zu/Warhammer40k_Dokumente:/import:ro" backend \
  npm run cli -- documents:import /import --user DEINNAME
```

Unter Windows (PowerShell) z. B. `-v "C:\Users\Du\Downloads\Warhammer40k_Dokumente:/import:ro"`.

## Wunschliste per Kommandozeile

```bash
docker compose run --rm -v "$PWD:/data:ro" backend npm run cli -- wishlist:import DEINNAME /data/wunschliste.json
docker compose exec backend npm run cli -- prices:check            # Preise jetzt prüfen (alle)
```

## Bestehende Modell-Bibliothek einlesen

1. In `.env` den Ordner eintragen, z. B. `LIBRARY_PATH=D:/3D_Printstuff` (Windows: Schrägstriche nach vorn).
2. `docker compose up -d` (der Ordner wird **nur lesend** als `/library` eingehängt).
3. In der Oberfläche **Verwaltung → Bibliothek und Desktop-Import → Jetzt einlesen**, oder im Terminal:

```bash
docker compose exec backend npm run cli -- library:import --user DEINNAME
```

Jedes Archiv (ZIP, RAR, 7z) wird ein Kit, lose Modelldateien eines Ordners zusammen ein Kit. Exakte Kopien eines
Archivs werden übersprungen. Ein zweiter Lauf nimmt nur Neues und Geändertes. Danach rechnet der Server Maße und
Vorschaubilder im Hintergrund (bei tausenden Dateien dauert das Stunden; die Seite ist währenddessen benutzbar).
Wie viele Kerne er dafür nimmt: `MESH_WORKERS` (Standard 2).

```bash
docker compose exec backend npm run cli -- files:process     # alles Offene jetzt auswerten und warten
```

Die Dateien werden in den Speicher (Volume `files`) **kopiert**: Plane den Platz deiner Bibliothek noch einmal ein.

## Daten aus der Desktop-App übernehmen

Nach dem Bibliotheks-Import: **Verwaltung → Bibliothek und Desktop-Import → catalog.db wählen**. Mit einer ZIP des
ganzen `data`-Ordners kommen auch die Fotos mit. Oder im Terminal (Datei vorher in den Container kopieren):

```bash
docker compose cp data/catalog.db backend:/tmp/catalog.db
docker compose exec backend npm run cli -- desktop:import /tmp/catalog.db --user DEINNAME
```

Details, was übernommen wird: [werkstatt.md](werkstatt.md#übernahme-aus-der-desktop-app).

## Backup und Wiederherstellung

```bash
sh scripts/backup.sh                         # -> backups/<Datum>/datenbank.dump + dateien.tar.gz
sh scripts/restore.sh backups/<Datum>        # überschreibt die aktuellen Daten (fragt nach)
```

Unter Windows die Skripte in **WSL** oder **Git Bash** ausführen. Kopiere Backups zusätzlich auf ein anderes Gerät.

## Im Heimnetz freigeben (optional)

Standard: nur dieser PC (`127.0.0.1:8080`). Für Handy/Laptop im selben WLAN in `.env`:

```
BIND_ADDRESS=0.0.0.0
```

`docker compose up -d`, dann ist die Seite unter `http://<IP-deines-PCs>:8080` erreichbar (IP: `ipconfig` bzw. `ip a`).
Die Windows-Firewall fragt evtl. nach. **Im Router keine Portweiterleitung einrichten**: Ohne HTTPS gehört die Seite
nicht ins Internet.

## Updates

```bash
git pull
docker compose up -d --build     # Migrationen laufen beim Start des Backends automatisch
```

Vorher ein Backup machen.

## Einstellungen (`.env`)

| Variable | Standard | |
|---|---|---|
| `DB_PASSWORD` | – | Pflicht |
| `BIND_ADDRESS` / `PORT` | `127.0.0.1` / `8080` | wo die Seite erreichbar ist |
| `MAX_UPLOAD_MB` | 500 | je Datei |
| `PRICE_CHECK_HOURS` | 12 | 0 = keine automatische Prüfung |
| `COOKIE_SECURE` | false | true erst mit HTTPS |
| `LOG_LEVEL` | info | `debug`, `warn` … |
| `LIBRARY_PATH` | `./library` | Ordner der bestehenden Bibliothek (nur lesend) |
| `MESH_WORKERS` | 2 | Threads für Vorschaubilder und Auswertung |
