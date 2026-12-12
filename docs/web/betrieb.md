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
