# 3. Projektstruktur

```
3Dino/
├── app/ pipeline/ mmcore.py …     Desktop-App (siehe Haupt-README)
├── Start 3Dino Web.bat            Web-App unter Windows starten
├── docs/                          diese Dokumentation
└── web/                           3Dino Web
    ├── config.example.json        Vorlage für config.json
    ├── requirements.txt           Python-Pakete (Laufzeit)
    ├── requirements-dev.txt       + pytest, httpx
    ├── Dockerfile, docker-compose.yml
    ├── shop-configs/              page-scraper-Auswahlen je Shop (<host>.json)
    ├── data/                      ENTSTEHT BEIM START, nie im Git: Datenbank, Uploads
    ├── threedino_web/             der Server (Python-Paket)
    │   ├── __main__.py            Kommandozeile: serve, user, wishlist, prices, db
    │   ├── app.py                 baut die FastAPI-App: Routen, Fehler → HTTP, CSP, Schutz gegen CSRF
    │   ├── config.py              Einstellungen (Standard → config.json → Umgebungsvariablen)
    │   ├── db.py                  SQLite-Verbindung, Migrationen, get_db()
    │   ├── users.py               Benutzer anlegen/ändern, Rollen, Regeln
    │   ├── auth.py                Sessions, current_user, require_admin  ← HIER KOMMT DEINE ANMELDUNG HIN
    │   ├── models3d.py            Modelle in der Datenbank: Suche, Anlegen, Rechte
    │   ├── storage.py             Dateien speichern, ZIP auspacken, umwandeln, Maße berechnen
    │   ├── wishlist.py            Wunschlisten: Felder, Summen, Verlauf, Import/Export
    │   ├── scheduler.py           startet die Preisprüfung alle N Stunden
    │   ├── prices/
    │   │   ├── http.py            kleiner HTTP-Client (in Tests austauschbar)
    │   │   ├── shops.py           Adapter: Shopify, WooCommerce, HTML (JSON-LD/Meta), Auswahl des Adapters
    │   │   ├── browser.py         Adapter über deinen page-scraper (echter Browser)
    │   │   ├── currency.py        EZB-Wechselkurse
    │   │   └── checker.py         der Prüflauf: Abfragen, Speichern, Protokoll
    │   └── api/
    │       ├── auth_routes.py     /api/auth/…
    │       ├── users_routes.py    /api/users…, /api/admin/users…
    │       ├── models_routes.py   /api/models…, /api/files…
    │       └── wishlist_routes.py /api/wishlist…, /api/prices…, /api/admin/price-…
    ├── static/                    die Oberfläche (ohne Build-Schritt)
    │   ├── index.html             Gerüst, Menü, Importmap für three.js
    │   ├── style.css              alle Styles (Farben wie Desktop-App)
    │   └── js/
    │       ├── app.js             Start, Anmeldung prüfen, Router (#/…)
    │       ├── api.js             fetch-Hülle, Upload mit Fortschritt, 401 → Login
    │       ├── ui.js              esc(), Formatierung, Toast, Dialoge
    │       ├── labels.js          Texte und Auswahllisten
    │       ├── viewer.js          3D-Ansicht (three.js)
    │       └── pages/             eine Datei pro Seite
    │           ├── login.js  models.js  model.js  upload.js
    │           └── wishlist.js  group.js  admin.js  profile.js
    └── tests/                     pytest: Benutzer/Auth, Modelle, Wunschliste, Preise
```

## Wer ruft wen?

Beispiel „Wunsch hinzufügen“:

```
pages/wishlist.js  editDialog() ──POST /api/wishlist/items──► api/wishlist_routes.py add_item()
                                                               ├─ Depends(current_user)  → auth.py (Session prüfen)
                                                               ├─ Depends(get_db)        → db.py (Verbindung)
                                                               └─ wishlist.create()      → clean() prüft Felder, INSERT
```

Beispiel „automatische Preisprüfung“:

```
app.py (Start) → scheduler.PriceScheduler.start() → Thread: alle 60 s next_run_at() prüfen
    → prices/checker.run_check()
        → currency.refresh()                    EZB-Kurse (max. 1× in 12 h)
        → shops.fetch_offer(url)                je URL einmal
            → pick_adapter(): browser | shopify | woocommerce | shopify? | html | skip
        → _apply(): Preis, Lager, previous_price, price_history
        → price_runs: Zähler und Protokoll
```
