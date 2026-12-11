# 2. Installation und Start

## Voraussetzungen

- **Python 3.11 oder neuer** (getestet mit 3.13)
- optional **Node.js 18+** und dein [page-scraper](https://github.com/Bumpel/page-scraper) für Shops mit Bot-Schutz

## Lokal starten

```bash
cd web
python -m venv .venv                  # empfohlen: eigene Umgebung
# Windows:  .venv\Scripts\activate     macOS/Linux:  source .venv/bin/activate
pip install -r requirements.txt
python -m threedino_web serve
```

Unter Windows geht auch ein Doppelklick auf **`Start 3Dino Web.bat`** im Hauptordner (ohne venv).

Dann http://localhost:8792 öffnen. Beim ersten Start gibt es noch keine Benutzer: Die Seite bietet an,
dich als ersten Admin anzulegen. Weitere Mitglieder legst du unter **Verwaltung** an, oder per Kommandozeile:

```bash
python -m threedino_web user add anna --name "Anna"
python -m threedino_web user add bernd --name "Bernd" --admin
python -m threedino_web user list
```

## Deine bisherige Wunschliste übernehmen

Entweder auf der Seite **Meine Wunschliste → Importieren** die `wunschliste.json` auswählen, oder:

```bash
python -m threedino_web wishlist import DEINNAME pfad/zu/wunschliste.json
```

Ein zweiter Import derselben Datei legt nichts doppelt an: Einträge mit gleicher `id` werden aktualisiert.

## Einstellungen

Standardwerte stehen in `web/threedino_web/config.py`. Ändern geht auf zwei Wegen:

1. `web/config.example.json` nach `web/config.json` kopieren und anpassen (wird nicht ins Git übernommen)
2. Umgebungsvariablen `THREEDINO_<NAME>`, z. B. `THREEDINO_PORT=9000` oder `THREEDINO_PRICE_CHECK_HOURS=6`

| Einstellung | Standard | Bedeutung |
|---|---|---|
| `host` | `127.0.0.1` | `0.0.0.0` = auch von anderen Geräten im Netz erreichbar |
| `port` | `8792` | |
| `data_dir` | `data` | Datenbank und Uploads. Relativ zu `web/`. |
| `auth_mode` | `dev` | `dev` = ohne Passwort, `password` = deine Implementierung |
| `session_days` | `30` | so lange bleibt man angemeldet |
| `cookie_secure` | `false` | `true`, sobald HTTPS läuft |
| `max_upload_mb` | `300` | Größe pro Datei |
| `max_zip_entries` | `500` | Dateien pro ZIP |
| `price_check_hours` | `12` | Abstand der automatischen Preisprüfung, `0` = aus |
| `price_check_delay_s` | `1.5` | Pause zwischen zwei Shop-Anfragen |
| `shopify_hosts`, `woocommerce_hosts`, `skip_hosts` | `[]` | zusätzliche Shops, siehe [07](07-wunschliste-und-preise.md) |
| `page_scraper_dir` | leer | Ordner des page-scrapers; leer = `../page-scraper` neben dem 3Dino-Ordner |
| `shop_config_dir` | `shop-configs` | Auswahl-Dateien für page-scraper |
| `node_bin` | `node` | Pfad zu Node.js |

## Für die Gruppe im eigenen Netz freigeben

```bash
python -m threedino_web serve --host 0.0.0.0
```

Dann erreichen andere Geräte im selben WLAN die Seite unter `http://<IP-deines-PCs>:8792`. Die Windows-Firewall
fragt beim ersten Start nach. **Im Modus `dev` kann sich jeder im Netz als jeder anmelden**; für das Internet
siehe [10-deployment.md](10-deployment.md).

## Entwickeln mit automatischem Neustart

```bash
python -m threedino_web serve --reload
```

Der Server startet neu, sobald sich eine Python-Datei ändert. Änderungen an HTML/JS/CSS brauchen nur ein
Neuladen im Browser.

## Häufige Probleme

| Meldung | Lösung |
|---|---|
| `ModuleNotFoundError: threedino_web` | Befehl im Ordner `web/` ausführen |
| `ModuleNotFoundError: mmcore` | Der Ordner `web/` muss im 3Dino-Repo liegen (er nutzt `../mmcore.py`) |
| `address already in use` | Port belegt: `--port 8793` |
| 3D-Ansicht bleibt leer | Hardwarebeschleunigung im Browser einschalten; WebGL muss gehen |
