# 3Dino – Projektdokumentation

3Dino besteht aus zwei Programmen in einem Repo:

| Teil | Ordner | Für wen | Läuft wo |
|---|---|---|---|
| **3Dino Desktop** | `app/`, `pipeline/`, `mmcore.py` … | dich allein: Katalog deiner lokalen Modellsammlung, Druckplanung, Kitbash | Windows-PC, nur `127.0.0.1` |
| **3Dino Web** | `web/` | deine Warhammer-Gruppe: Modelle hochladen und ansehen, Wunschlisten mit Preisprüfung | beliebiger Server oder PC (Windows, Linux, macOS, Docker) |

Diese Dokumentation beschreibt vor allem **3Dino Web**, die Gruppen-Webseite. Die Desktop-App ist im
[Haupt-README](../README.md) beschrieben.

## Inhalt

1. [Überblick und Architektur](01-ueberblick.md) – was die Webseite kann und wie die Teile zusammenspielen
2. [Installation und Start](02-installation-und-start.md) – lokal ausprobieren in 5 Minuten
3. [Projektstruktur](03-projektstruktur.md) – welche Datei wofür zuständig ist
4. [Datenbank](04-datenbank.md) – Tabellen, Migrationen, Sicherung
5. [Benutzer und Anmeldung](05-benutzer-und-auth.md) – **das User-System und deine Anleitung für die eigene Authentifizierung**
6. [3D-Modelle](06-3d-modelle.md) – Upload, Umwandlung, Viewer, Vorschaubilder
7. [Wunschliste und Preisprüfung](07-wunschliste-und-preise.md) – Shop-Adapter, page-scraper, Zeitplan, Import
8. [API-Referenz](08-api.md) – alle Endpunkte
9. [Frontend](09-frontend.md) – Seiten, Router, eigene Seiten hinzufügen
10. [Betrieb und Deployment](10-deployment.md) – Server, HTTPS, Docker, Backups
11. [Weiterentwickeln](11-weiterentwickeln.md) – Tests, Konventionen, Kochrezepte, Ideen

## Die wichtigsten Befehle

Alle Befehle im Ordner `web/` ausführen:

```bash
pip install -r requirements.txt                          # einmalig
python -m threedino_web serve                            # Server starten -> http://localhost:8792
python -m threedino_web user add NAME --admin            # Admin anlegen
python -m threedino_web wishlist import NAME wunschliste.json
python -m threedino_web prices check                     # Preise jetzt prüfen
python -m pytest                                         # Tests (vorher: pip install -r requirements-dev.txt)
```

## Stand

- Fertig: Benutzer mit Rollen, Sessions, Modelle hochladen und in 3D ansehen, Wunschlisten mit Import,
  Preisverlauf und automatischer Preisprüfung, Verwaltung, Tests.
- **Offen und für dich vorgesehen: die Anmeldung mit Passwort.** Bis dahin läuft die Seite im Modus `dev`,
  in dem man sich nur durch Auswahl seines Namens anmeldet. So nicht öffentlich ins Internet stellen.
  Anleitung: [05-benutzer-und-auth.md](05-benutzer-und-auth.md).
