# 11. Weiterentwickeln

## Tests

```bash
cd web
pip install -r requirements-dev.txt
python -m pytest              # alle
python -m pytest -k wishlist  # nur passende
python -m pytest -x -vv       # beim ersten Fehler anhalten, ausführlich
```

| Datei | Prüft |
|---|---|
| `tests/test_users_auth.py` | Login-Pflicht, Setup, Sessions, Benutzernamen, letzter Admin, Deaktivieren, CSRF-Schutz, 501 für Passwörter |
| `tests/test_models.py` | Upload, Maße/Volumen, ZIP (auch `../`-Pfade), Umwandlung Text-STL/3MF, kaputte Dateien, Suche, Rechte, Vorschaubild, Löschen |
| `tests/test_wishlist.py` | Import im alten Format, Summen, erneuter Import, Export, Rechte, Währungsumrechnung |
| `tests/test_prices.py` | Adapter (Shopify, WooCommerce, JSON-LD, Meta, page-scraper-Zeilen), ganzer Prüflauf ohne Internet, Sperre, Zeitplan |

Jeder Test bekommt eine frische Datenbank in einem Temp-Ordner (`conftest.py`). Netzwerk wird in den Preis-Tests
durch `FakeHttp` ersetzt, die Tests laufen also offline und schnell.

Die Oberfläche ist nicht automatisch getestet. Ein Rundgang mit Playwright ist eine gute Erweiterung:
Admin anlegen → Modell hochladen → Wunschliste importieren → Benutzer anlegen → abmelden.

## Konventionen

- **Sprache**: Oberfläche, Fehlermeldungen und Doku auf Deutsch; Namen im Code auf Englisch.
- **Python**: Fachlogik in eigenen Modulen, Routen nur als dünne Schicht. Fachfehler als eigene Exception
  (`UserError`, `WishError`, `StorageError`, `ModelError`) werfen; `app.py` macht HTTP-Codes daraus.
- **SQL**: immer mit Platzhaltern (`?`), nie Werte per f-String in SQL einsetzen. Spaltennamen in f-Strings nur
  aus festen Listen im Code (wie `models3d.EDITABLE`), nie aus Benutzereingaben.
- **Zeit**: Unix-Sekunden als REAL (`db.now()`), Datumsangaben ohne Uhrzeit als `JJJJ-MM-TT`.
- **JS**: jedes Datum aus dem Server mit `esc()` ins HTML.

## Kochrezepte

### Ein neues Feld für Modelle, z. B. „Bemalt von“

1. Migration in `db.py` anhängen: `ALTER TABLE models ADD COLUMN painted_by TEXT;`
2. `models3d.EDITABLE` um `"painted_by"` ergänzen (damit Anlegen, Ändern und Suche es kennen).
3. `api/models_routes.py`: im `ModelIn` ein Feld `painted_by: str | None = None`, beim Upload
   `painted_by: str = Form("")` und an `models3d.create` weitergeben.
4. Oberfläche: Eingabefeld in `upload.js` und im `editDialog` in `model.js`, Anzeige im Kopf von `model.js`.
5. Test in `tests/test_models.py`.

### Ein neuer Endpunkt

```python
# api/models_routes.py
@router.get("/api/models/{model_id}/stats")
def stats(model_id: int, db: sqlite3.Connection = Depends(get_db), user: User = Depends(current_user)):
    m = _model_or_404(db, model_id)
    return {"parts": len(m["files"]), "ml": sum(f["volume"] or 0 for f in m["files"]) / 1000}
```

Neue Bereiche bekommen eine eigene Datei `api/<bereich>_routes.py` mit `router = APIRouter(...)`, die in
`api/__init__.py` bei `ROUTERS` eingetragen wird.

### Ein Shop-Adapter

Siehe [07-wunschliste-und-preise.md](07-wunschliste-und-preise.md#eigenen-shop-adapter-schreiben).

## Ideen für später

Grob nach Aufwand sortiert:

- **Benachrichtigung bei Preissenkung**: nach einem Lauf die Einträge mit `price_changed_at` seit dem letzten Lauf
  sammeln und per E-Mail oder Discord-Webhook schicken (`checker.run_check` gibt `log` zurück).
- **Zielpreis je Wunsch** („Bescheid sagen unter 40 €“): Spalte `target_price`, Hinweis in der Liste.
- **Kommentare und Likes** an Modellen für die Gruppe.
- **Preisverlauf als Diagramm** statt Tabelle (die Daten kommen schon aus `/history`).
- **Modelle aus der Desktop-App übernehmen**: Die Desktop-Datenbank (`data/catalog.db`) kennt Kits, Dateien und
  Renderbilder; ein Import-Befehl könnte ausgewählte Kits mit Dateien (`mmcore.extract_chain`) und Vorschau
  (`data/thumbs`) hochladen.
- **Mehr Formate**: Slicer-Dateien über `slicerfmt.py`, Blender über die Desktop-Pipeline.
- **Druckliste der Gruppe**: wer druckt was für wen, mit Harzbedarf aus `volume`.
- **Armeelisten / Roster** wie in der Desktop-App, aber geteilt.
- **Wunschliste ↔ Modelle verknüpfen**: „gibt es schon als STL bei Anna“.
- **Größere Installationen**: SQLite reicht für viele Nutzer. Erst bei echtem Bedarf auf PostgreSQL wechseln
  (dann SQL-Dialekt beachten, `?` → `%s`).

## Nützliche Links

- FastAPI-Tutorial (deutsch in Teilen): https://fastapi.tiangolo.com/tutorial/
- SQLite in Python: https://docs.python.org/3/library/sqlite3.html
- three.js-Handbuch: https://threejs.org/manual/
- OWASP Cheat Sheets (Sicherheit): https://cheatsheetseries.owasp.org/
