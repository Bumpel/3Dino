# 10. Betrieb und Deployment

## Vorher: Anmeldung

Solange `auth_mode` auf `dev` steht, kann sich **jeder, der die Seite erreicht, als jeder Benutzer anmelden**,
auch als Admin. Deshalb:

- `dev` nur auf dem eigenen Rechner oder im eigenen WLAN mit Leuten, denen du vertraust.
- Für das Internet erst die Anmeldung bauen ([05](05-benutzer-und-auth.md)), dann `auth_mode: "password"` und HTTPS.
- Übergangslösung: die Seite nur über ein VPN wie [Tailscale](https://tailscale.com/) oder WireGuard erreichbar
  machen. Dann sehen sie nur Geräte in eurem privaten Netz.

## Variante A: direkt auf einem Server oder Raspberry Pi (Linux)

```bash
git clone https://github.com/Bumpel/3Dino.git && cd 3Dino/web
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp config.example.json config.json            # anpassen
.venv/bin/python -m threedino_web user add DEINNAME --admin
```

Als Dienst mit systemd (`/etc/systemd/system/3dino-web.service`):

```ini
[Unit]
Description=3Dino Web
After=network-online.target

[Service]
User=dino
WorkingDirectory=/home/dino/3Dino/web
ExecStart=/home/dino/3Dino/web/.venv/bin/python -m threedino_web serve
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now 3dino-web
journalctl -u 3dino-web -f        # Protokoll ansehen
```

Für Shops mit Bot-Schutz zusätzlich Node.js und page-scraper neben `3Dino/` installieren ([07](07-wunschliste-und-preise.md)).

## Variante B: Docker

> Die Docker-Dateien sind geschrieben, aber noch **ungetestet**. Bitte einmal bauen und ausprobieren.

```bash
cd 3Dino
docker compose -f web/docker-compose.yml up -d --build
docker compose -f web/docker-compose.yml exec web python -m threedino_web user add DEINNAME --admin
```

- Daten liegen in `web/data/` auf dem Host. Der Container läuft als Benutzer mit UID 1000; gehört der Ordner
  jemand anderem: `sudo chown -R 1000 web/data`.
- Einstellungen über `environment:` in `docker-compose.yml` (`THREEDINO_…`).
- page-scraper ist im Image nicht enthalten. Wer ihn im Container braucht, baut ein eigenes Image auf Basis von
  `mcr.microsoft.com/playwright` mit Python, oder betreibt 3Dino Web nach Variante A.

## HTTPS mit einem Reverse Proxy

Der Python-Server selbst spricht nur HTTP. Davor gehört ein Reverse Proxy, der HTTPS macht. Am einfachsten
mit [Caddy](https://caddyserver.com/) (holt sich das Zertifikat selbst):

```
# /etc/caddy/Caddyfile
3dino.deine-domain.de {
    request_body {
        max_size 1GB
    }
    reverse_proxy 127.0.0.1:8792
}
```

Mit nginx:

```nginx
server {
    server_name 3dino.deine-domain.de;
    client_max_body_size 1g;                   # große Modelle
    location / {
        proxy_pass http://127.0.0.1:8792;
        proxy_set_header Host $host;            # wichtig für den Schutz gegen fremde Seiten (Origin-Prüfung)
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
    }
    # listen 443 ssl; ... (z. B. mit certbot)
}
```

Danach in `config.json`: `"cookie_secure": true`.

## Wichtig: nur ein Worker

Die automatische Preisprüfung läuft als Thread im Serverprozess. Mit mehreren Workern
(`uvicorn --workers 4`) würde jeder seine eigene Prüfung starten. `python -m threedino_web serve` startet immer
genau einen Worker; das reicht für eine Gruppe locker.

## Sicherung

Siehe [04-datenbank.md](04-datenbank.md#sichern-und-wiederherstellen). Kurz: regelmäßig `data/` sichern,
die Datenbank im Betrieb mit `sqlite3 … ".backup …"`.

## Aktualisieren

```bash
git pull
.venv/bin/pip install -r requirements.txt   # falls neue Pakete dazukamen
sudo systemctl restart 3dino-web            # Migrationen laufen beim Start automatisch
```
