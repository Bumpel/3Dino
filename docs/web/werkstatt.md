# Werkstatt: die Funktionen aus der Desktop-App

Die Desktop-App (Python, `app/` und `pipeline/`) lief auf einem PC und hatte eine ganze Bibliothek im Blick. Die
Web-App macht dasselbe für die ganze Gruppe. Hier steht, wie die Teile zusammenspielen und wo sie im Code liegen.

## Kits und Teile

| Desktop | Web | Tabelle |
|---|---|---|
| Kit (ein Archiv oder Ordner) | Kit = „Modell“ | `models` |
| Datei im Kit | Teil | `model_files` |
| Markierungen, Log, Fotos … per SHA-1 | dasselbe per SHA-256, **je Benutzer** | `marks`, `print_log`, `photos` … |

Alles Persönliche hängt am **Inhalt** einer Datei (`file_sha`), nicht an der Zeilen-ID. Wird ein Kit gelöscht und
neu hochgeladen, sind Markierungen, Log und Fotos wieder da. Die SHA-1 jeder Datei wird zusätzlich gespeichert, damit
sich die Daten der Desktop-App zuordnen lassen.

## Vom Upload zum fertigen Teil

```
Upload / Bibliothek ──► intake.ts ──► model_files (render_state = pending)
                         │ Typ am Inhalt prüfen, Archive (ZIP/RAR/7z, verschachtelt) auspacken
                         │ Teiletyp, Supports, Titel, "do not print" aus dem Namen (tags.ts)
                         ▼
             processing.ts (Hintergrund) ──► MeshPool (Worker-Threads) ──► mesh/process.ts
                         │ Maße, Volumen, Stücke, offene Kanten, Vorschau, 6 Ansichten, Formvektor
                         │ Bilder unter renders/<sha256>/ im Speicher
                         ▼
             finalizeModel(): ganzes Modell, Basengröße, "check size", Größenkorrektur (scalefix.ts)
```

- **Warum im Hintergrund?** Ein großes Kit auszuwerten dauert Sekunden bis Minuten. Der Upload antwortet sofort, die
  Seite zeigt „Wird ausgewertet …“ und fragt alle 3 Sekunden nach.
- **Warum Worker-Threads?** Rendern ist reine Rechenarbeit. Im Hauptthread würde der Server so lange auf keine Anfrage
  antworten (`mesh/pool.ts`, `mesh/worker.ts`).
- **Warum ein eigener Renderer?** Die Desktop-App hat Blender gestartet. Im Docker-Image wäre Blender riesig;
  `mesh/render.ts` ist ein kleiner Software-Rasterizer (flach schattiert, orthografisch, 2× Supersampling).
- **Gleiche Datei, gleiche Bilder:** Bilder liegen unter der SHA-256; eine Kopie in einem anderen Kit übernimmt die
  Ergebnisse, statt neu zu rechnen.
- **Abgestürzt?** Dateien mit `render_state = pending` werden beim nächsten Start weiter ausgewertet.

### Erkennung aus dem Dateinamen (`services/tags.ts`, Port von `pipeline/finalize.py`)

| Was | Regel |
|---|---|
| Teiletyp | Liste von Mustern, erste passende gewinnt (Base vor Kopf vor Schulter … vor Waffe); sonst der Ordnername |
| Supports | `unsupported`, `nosup` … gewinnt vor `presupported`, `_sup` … |
| Titel | Zufalls-Anhänge und `(1)` weg, `_`/`-` zu Leerzeichen, klein geschriebenes groß |
| nicht drucken | `do not print`, `preview only` … im Namen |
| Basengröße | Teil „Base“ mit Maßen nah an 25–160 mm rund oder einem ovalen Standardmaß |
| ganzes Modell | Kit in einer Figuren-Kategorie mit genau einer Mesh-Datei |
| Größe prüfen | unter 1 / über 600 mm, Base mit Größe im Namen passt nicht, 5× größer/kleiner als gleichartige Teile |

Was ein Mitglied von Hand ändert (`user_edited`), fasst die Erkennung nicht mehr an. „Zurücksetzen“ holt sie zurück.

### Größenkorrektur (`services/scalefix.ts`, Port von `pipeline/scale_fix.py`)

Für Dateien mit „check size“ sucht der Server einen Faktor, in dieser Reihenfolge: dasselbe Modell in richtiger Größe
im Kit, eine Base mit Größe im Namen (dann hat das ganze Kit die falsche Einheit), ein sauberer Einheitenfaktor
(×10, ×25,4 …) gegenüber gleichartigen Teilen, sonst eine Schätzung. Die Dateien werden **nicht verändert**: Der Faktor
gilt im Export („Größenkorrekturen anwenden“) und im Plattenplaner. Eigene Angaben (Teil-Seite, Größenvergleich,
ganzes Kit in 3D) schlagen jede Schätzung.

## Werkzeuge im Browser

| Werkzeug | Seite | Logik |
|---|---|---|
| Plattenplaner | `/planner` | `shared/src/planner.ts` (MaxRects, getestet), Drucker in `shared/src/reference.ts` |
| Größenvergleich | `/compare` | Kacheln aus dem 6-Ansichten-Bild (vorne, Seite, oben) im selben Maßstab wie die Referenz-Minis |
| Ganzes Kit in 3D | `/models/:id/3d` | `frontend/src/tools/assembly/engine.ts` (three.js imperativ, TransformControls) |
| Kitbash | `/kitbash` | `frontend/src/tools/kitbash/engine.ts`; Andocken nutzt `/api/parts/:id/sockets` |
| Squad | `/squad` | `frontend/src/tools/squad/squad.ts` (getestet) |

Die 3D-Werkzeuge sind **bewusst kein React-Three-Fiber**, anders als der Viewer: Szene, Auswahl, Rückgängig und
TransformControls leben in einer Klasse; React zeigt nur die Knöpfe und bekommt Änderungen gemeldet. So bleibt der
Port nah am Original und die Szene wird nicht bei jedem Rendern der Oberfläche neu gebaut.

Koordinaten: Der Server liefert jedes Teil als STL in **Z-oben** (OBJ wird gedreht wie in der Desktop-App). Der Kitbash
speichert je Teil eine 4×4-Matrix (spaltenweise wie `Matrix4.elements`), der Export „backt“ sie in die Originaldatei
(`mesh/stlwrite.ts`, gespiegelte Teile bekommen ihre Dreiecke umgedreht).

Rückgängig: Markierungen, Druckliste und Bearbeitungen nehmen Strg+Z/Strg+Y zurück (`frontend/src/lib/undo.ts`).
Kitbash und „ganzes Kit in 3D“ haben ihren eigenen Verlauf (`data-local-undo`).

## Übernahme aus der Desktop-App

`services/desktop.ts` liest `catalog.db` mit dem in Node eingebauten SQLite (`node:sqlite`). Übernommen wird **für den
Benutzer, der importiert**:

| Desktop-Tabelle | Web |
|---|---|
| `marks` | Markierungen |
| `user_edits` | Namen/Teiletyp/Supports/Tags der Teile, Titel/Fraktion … der Kits (Kits über den Quellpfad) |
| `kits` (unit, utype, era, armour), `files.checked` | Kit-Angaben aus der Durchsicht, „geprüft“ |
| `printlog`, `photos` (+ Ordner `photos/` in der ZIP) | Druck-Log, Fotos |
| `recipes`, `recipe_links` | Farbrezepte und Verknüpfungen |
| `rosters`, `wishes` | Armeelisten, Gesucht |
| `lists` | Listen, Kitbashes, Squads |
| `scale_fixes`, `user_scale` | Größenkorrekturen (eigene Angaben bleiben eigene) |
| `flags` | Meldungen |
| `settings` `assembly:<Quelle>` | Anordnung „ganzes Kit in 3D“ |

Zuordnung über die SHA-1: Was es in der Web-Bibliothek nicht gibt, wird gezählt („übersprungen“) und beim nächsten
Import nach dem Bibliotheks-Import nachgeholt. Mehrfaches Importieren verdoppelt nichts.

## Was anders ist als in der Desktop-App

- **Mehrere Benutzer:** Markierungen, Listen, Log, Rezepte, Armeelisten, Gesucht und Einstellungen gehören jedem selbst.
  Katalog-Angaben (Teiletyp, Größe) gelten für alle; ändern darf sie, wer das Kit hochgeladen hat, oder ein Admin.
  Meldungen („Label falsch?“) kann jeder schreiben, ein Admin übernimmt oder verwirft sie.
- **Exporte** landen nicht in einem Ordner, sondern kommen als ZIP-Download.
- **„Ordner öffnen“** und **„An Blender senden“** gibt es nicht (lokale Programme).
- **Vorschaubilder** sind PNG aus dem eigenen Renderer statt WebP aus Blender.
