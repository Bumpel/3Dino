# 1. Überblick und Architektur

## Was die Webseite kann

**Modelle**
- Jedes Mitglied lädt STL-, OBJ- oder 3MF-Dateien hoch, auch mehrere auf einmal oder als ZIP. Bilder (JPG, PNG, WebP) gehen auch.
- Mehrere Dateien bilden ein *Modell* (z. B. Körper, Kopf und Base eines Bausatzes).
- 3D-Ansicht im Browser mit drehen, zoomen, Drahtgitter und Raster. Alle Teile nebeneinander oder einzeln.
- Maße in mm, Dreiecke und ungefähres Harzvolumen pro Teil.
- Vorschaubilder entstehen automatisch aus der 3D-Ansicht; man kann auch eine eigene Ansicht speichern.
- Suche, Filter nach Fraktion, Kategorie und Uploader. Download der Originaldateien.
- Bearbeiten und Löschen darf nur, wer das Modell hochgeladen hat, oder ein Admin.

**Wunschlisten**
- Jedes Mitglied hat eine eigene Liste; alle in der Gruppe können sie ansehen (praktisch für Geschenke).
- Felder wie in deiner bisherigen `wunschliste.json`; die Datei lässt sich direkt importieren.
- „Daten holen“: URL einfügen, Name, Preis und Lagerstand kommen aus dem Shop.
- Automatische Preisprüfung alle 12 Stunden (einstellbar), Preisverlauf je Eintrag,
  Hinweis „▼ günstiger seit …“, Summen gesamt und je Shop, Fremdwährungen mit EZB-Kurs umgerechnet.
- Shops mit Bot-Schutz können über deinen **page-scraper** (echter Browser) abgefragt werden.

**Benutzer**
- Mehrere Benutzer mit Rollen `admin` und `member`, Profil, Deaktivieren.
- Alles hinter Anmeldung: ohne Session antwortet jede Route mit HTTP 401.
- Anmeldung im Modus `dev` ohne Passwort, bis du die echte Anmeldung baust.

## Architektur

```
 Browser (Vanilla-JS, three.js)                       Server (Python, FastAPI)                     Festplatte
┌─────────────────────────────┐   JSON / Dateien   ┌─────────────────────────────────┐        ┌───────────────────────┐
│ static/index.html           │ ─────────────────► │ app.py        Middleware, CSP   │        │ data/3dino-web.db     │
│ js/app.js     Router        │   Cookie:          │ api/*.py      Routen            │ ─────► │   (SQLite)            │
│ js/pages/*    Seiten        │   threedino_session│ auth.py       Sessions, Login   │        │ data/models/<id>/...  │
│ js/viewer.js  3D-Ansicht    │ ◄───────────────── │ users.py      Benutzer          │        │   Originale, .view.stl│
│ js/api.js     fetch-Hülle   │                    │ models3d.py   Modelle (DB)      │        │   Vorschaubilder      │
└─────────────────────────────┘                    │ storage.py    Dateien, Umwandl. │        └───────────────────────┘
                                                    │ wishlist.py   Wunschlisten      │
                                                    │ prices/       Preisprüfung ─────┼──► Shops (Shopify, WooCommerce,
                                                    │ scheduler.py  Zeitplan (Thread) │        HTML, page-scraper), EZB-Kurse
                                                    └─────────────────────────────────┘
```

### Schichten im Server

1. **Routen** (`api/*.py`): nehmen HTTP-Anfragen an, prüfen per `Depends(current_user)` die Anmeldung und
   Rechte, rufen die Fachlogik auf und geben JSON zurück. Keine SQL-Befehle hier, außer kleinen Listen.
2. **Fachlogik** (`users.py`, `models3d.py`, `wishlist.py`, `storage.py`, `prices/`): reine Python-Funktionen,
   die eine Datenbankverbindung bekommen. Sie werfen eigene Fehler (`UserError`, `WishError`, …), die `app.py`
   in HTTP-Statuscodes übersetzt (400, 403, 409, 501).
3. **Datenbank** (`db.py`): SQLite mit nummerierten Migrationen.

Diese Trennung macht Tests einfach (Fachlogik ohne HTTP testbar) und hält die Routen kurz.

### Warum diese Technik?

| Entscheidung | Grund |
|---|---|
| **FastAPI** | Moderne Python-Webbibliothek. `Depends(...)` ist genau der Haken, an dem die Anmeldung hängt. Unter `/api/docs` gibt es eine automatisch erzeugte, klickbare API-Übersicht. |
| **SQLite** | Eine Datei, kein eigener Datenbankserver. Für eine Gruppe mehr als genug. Sicherung = Datei kopieren. |
| **Vanilla-JS, kein Build-Schritt** | Wie die Desktop-App: Datei ändern, Seite neu laden, fertig. Kein npm, kein Bundler. |
| **three.js aus `app/static/vendor`** | Dieselbe Version wie in der Desktop-App, keine doppelte Kopie im Repo. |
| **Vorschaubilder im Browser rendern** | Der Server braucht kein Blender. Der Browser zeigt das Modell sowieso an und schickt ein Bild davon. |
| **Preisprüfung im Server-Prozess** | Kein zusätzlicher Dienst (Cron, Celery) nötig. Dafür muss der Server mit **einem** Worker laufen. |

### Verhältnis zur Desktop-App

Die Web-App teilt sich mit der Desktop-App:
- `mmcore.py`: 3MF → STL, Text-STL → Binär-STL, Reparatur falscher Dreieckszahlen (`storage.py` importiert das)
- `app/static/vendor/`: three.js mit OrbitControls, STLLoader, OBJLoader
- `app/static/logo.svg`

Sonst sind beide unabhängig: eigene Datenbank, eigener Port (Desktop 8791, Web 8792), eigene Oberfläche.
