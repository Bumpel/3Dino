# 3Dino Web – Referenzlösung

> **Für den Vergleich gedacht.** Das ist die fertige Lösung zum Issue-Board. Bau deine eigene Version Issue für Issue
> und schau hier erst nach, wenn dein PR fertig ist. Viele Wege sind richtig; die Begründungen stehen in den
> Kommentaren im Code und in [architektur.md](architektur.md).

Eine Webseite für die Warhammer-Gruppe:

- **Modelle**: STL, OBJ, 3MF, Bilder oder ZIPs hochladen, im Browser in 3D ansehen, Maße und Harzbedarf, Vorschaubilder, Suche und Filter
- **Dokumente**: PDFs und Bilder in Ordnern, im Browser ansehen, herunterladen, ganze Ordner per Kommandozeile importieren
- **Wunschlisten**: eine pro Mitglied, Import/Export im Format der alten `wunschliste.json`, Summen je Shop, Preisverlauf
- **Preisprüfung**: automatisch alle 12 Stunden (Shopify, WooCommerce, JSON-LD/Meta, optional page-scraper), EZB-Kurse
- **Benutzer**: Rollen `admin` und `user`, Anmeldung mit Passwort (Argon2id), Sessions, Schutz gegen Raten und CSRF

```
Browser ──► frontend (nginx: React-App + /api weiterreichen) ──► backend (Fastify, Node 24) ──► db (PostgreSQL 17)
                                                                              └──────────────► Volume "files" (Modelle, PDFs, Bilder)
```

## Schnellstart mit Docker (nur auf diesem PC)

Voraussetzung: Docker (unter Windows Docker Desktop mit WSL 2). Alles im Terminal, im Hauptordner des Repos:

```bash
cp .env.example .env          # danach in .env ein eigenes DB_PASSWORD eintragen
docker compose up -d --build  # baut die Images und startet Datenbank, Backend, Frontend
docker compose ps             # alle drei sollten "running"/"healthy" sein
docker compose exec backend npm run cli -- user:create DEINNAME --name "Dein Name" --admin
```

Dann **http://localhost:8080** öffnen und anmelden. Die Seite ist nur von diesem PC aus erreichbar
(`127.0.0.1`). Weitere Mitglieder legst du in der Oberfläche unter **Verwaltung** an.

Deine Wunschliste übernehmen: **Meine Wunschliste → Importieren** und die `wunschliste.json` wählen.
Deine PDFs übernehmen: siehe [betrieb.md](betrieb.md#dokumente-ordnerweise-importieren).

## Weiter lesen

| Datei | Inhalt |
|---|---|
| [entwicklung.md](entwicklung.md) | Ohne Docker entwickeln, Tests, Migrationen, Projektstruktur |
| [architektur.md](architektur.md) | Aufbau, Entscheidungen, Sicherheit, Stolperfallen |
| [api.md](api.md) | Fehlerformat und alle Endpunkte |
| [betrieb.md](betrieb.md) | Docker im Alltag, Benutzer, Import, Backup, Heimnetz, Updates |

## Was bewusst (noch) fehlt

- **Zugriff aus dem Internet**: absichtlich nicht eingerichtet. Dafür braucht es HTTPS (Issue „Deployment auf den Server mit HTTPS“).
- **S3/MinIO** als Dateispeicher (optionales Issue): Die Schnittstelle `FileStorage` ist vorbereitet, eingebaut ist der Ordner/Volume-Speicher.
- **page-scraper im Docker-Image**: Der Browser-Adapter ist eingebaut, braucht aber Node + page-scraper neben dem Backend (`PAGE_SCRAPER_DIR`). Im Container ist kein Chromium.
