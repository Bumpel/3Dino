# 6. 3D-Modelle

## Ablauf beim Hochladen

```
upload.js  ── multipart POST /api/models (title, faction, …, files[]) ──►  models_routes.create()
                                                                         1. models3d.create()     → Zeile in models
                                                                         2. storage.save_upload() je Datei
                                                                              - Endung prüfen
                                                                              - höchstens max_upload_mb kopieren, SHA-1 berechnen
                                                                              - .zip → auspacken (nur Modelle/Bilder)
                                                                              - _process(): umwandeln + Maße
                                                                         3. models3d.add_files()  → Zeilen in model_files
                                                                         Fehler in 2. → Modell und Dateien wieder weg
◄── {id, files, errors} ── weiter zu #/models/<id>
model.js lädt die Teile in den Viewer; gibt es noch kein Vorschaubild, wird das erste Bild der
3D-Ansicht als PNG geschickt: PUT /api/models/<id>/thumbnail
```

## Formate

| Endung | Was passiert | Viewer bekommt |
|---|---|---|
| `.stl` binär | nichts | Original |
| `.stl` mit falscher Dreieckszahl im Kopf | reparierte Kopie (`mmcore.repair_stl`) | `.view.stl` |
| `.stl` als Text | Binär-Kopie (`mmcore.text_stl_to_binary`), oft 5× kleiner | `.view.stl` |
| `.obj` | nichts, Maße aus den `v`-Zeilen | Original (wird um 90° gedreht, OBJ ist Y-oben) |
| `.3mf` | flach in eine STL (`mmcore.convert_3mf`, inkl. Komponenten und Einheiten) | `.view.stl` |
| `.jpg .png .webp` | Bild des Modells, erscheint in der Galerie und als Vorschau, wenn es kein gerendertes gibt | Bild |
| `.zip` | Modelle und Bilder darin werden einzeln gespeichert, Ordnernamen bleiben im Anzeigenamen | – |

Nicht unterstützt: `.blend`, `.7z`, `.rar` und Slicer-Dateien (`.ctb`, `.lys`, …). Die Desktop-App kann einige
davon; wie man das übernimmt, steht in [11-weiterentwickeln.md](11-weiterentwickeln.md).

Kann eine Datei nicht gelesen werden, wird sie trotzdem gespeichert (Download geht), bekommt aber einen
`error`-Text und erscheint nicht in der 3D-Ansicht.

## Sicherheit beim Upload

- Dateinamen aus dem Upload werden **nie** als Pfad benutzt. Gespeichert wird unter einem zufälligen Namen
  (`uuid4().hex + Endung`) im Ordner `data/models/<modell-id>/`. Ein ZIP-Eintrag wie `../../evil.stl` kann also
  nichts außerhalb anrichten (Test: `test_zip_is_unpacked_safely`).
- Größenbegrenzung pro Datei (`max_upload_mb`), auch beim Auspacken; ZIPs mit mehr als `max_zip_entries`
  Dateien oder mehr als dem Vierfachen der Größe ausgepackt werden abgelehnt (Schutz vor ZIP-Bomben).
- Vorschaubilder: nur PNG/WebP/JPEG, Inhalt wird an den ersten Bytes geprüft, Größe begrenzt.
- Dateien werden nur an angemeldete Benutzer ausgeliefert.

## Maße und Harz

`storage.stl_stats()` liest die STL blockweise (auch große Dateien brauchen wenig Speicher):
- **Maße**: Bounding Box in mm (X × Y × Z, Z = Höhe)
- **Volumen**: Summe der Tetraeder-Volumen zum Ursprung (Divergenzsatz). Stimmt für geschlossene Netze; bei
  offenen Netzen ist es eine Schätzung. Angezeigt in ml (= cm³) als grober Harzbedarf ohne Stützen.

## Der Viewer (`static/js/viewer.js`)

```js
const v = await openViewer(stageElement, files, { onLoaded });
await v.capture();   // PNG-Blob 800×600 der aktuellen Ansicht (Raster ausgeblendet)
v.dispose();         // Grafikspeicher freigeben – beim Seitenwechsel wichtig
```

- Lädt die Dateien über `/api/files/<id>/view`, der Header `X-Mesh-Format` sagt `.stl` oder `.obj`.
- Stellt mehrere Teile nebeneinander auf den Boden (Z = 0), jedes in einer leicht anderen Farbe.
- Normalen werden immer neu berechnet, weil viele Programme keine in die STL schreiben.
- Zeichnet nur, wenn sich etwas bewegt (schont Akku und Grafikkarte).
- „Alle Teile“ lädt höchstens 12 Dateien bzw. 150 MB auf einmal (`ALL_MAX_PARTS`, `ALL_MAX_BYTES` in `pages/model.js`).

## Speicherplatz

Uploads liegen unverändert in `data/models/`. Plane großzügig: Bausätze sind schnell mehrere hundert MB.
Löschen eines Modells löscht seinen ganzen Ordner.
