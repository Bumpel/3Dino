<p align="center"><img src="app/static/logo.svg" width="120" alt="3Dino logo"></p>

# 3Dino

A local catalog and print planner for your 3D printing files. It runs on your own computer, works offline and never changes your model files.

## What it does

- Reads your model folders and archives (STL, OBJ, 3MF, Blend, plus `.lys`, `.chitubox` and `.ctb` slicer files) and renders each unique file from six angles.
- Search, filter and rename models, and view any of them in 3D.
- View a whole multi-part kit in 3D, arrange the parts, and keep their sizes linked.
- Build print lists and export them to a folder.
- Plan build plates for resin printers, with print time and resin estimates.
- Compare model sizes with typical tabletop miniatures.
- Combine parts in a kitbash builder. Track what you printed and painted.

## 3Dino Web: the group website

`web/` holds a second program: a website for a whole gaming group. Members upload their 3D models and view them in
3D in the browser, and everyone keeps a wishlist whose prices are checked automatically. It runs on any computer
or server with Python (Windows, Linux, macOS, Docker), separate from the desktop app.

```bash
cd web
pip install -r requirements.txt
python -m threedino_web serve        # http://localhost:8792
```

On Windows, `Start 3Dino Web.bat` does the same. Its full documentation is in German, in [docs/](docs/README.md).
Sign-in with passwords is still open: until it is built, the site runs in a development mode without passwords
and must not be put on the internet.

## Run it

You need Windows, Python 3.12 or newer with `numpy` and `pillow`, and [Blender](https://www.blender.org) for rendering.

1. Put your models in a folder named `3D_Printstuff` beside this one, or copy `config.example.json` to `config.json` and set your own paths.
2. Run `Update Catalog.bat` to build the catalog. Only new or changed files are processed on later runs.
3. Run `Start 3Dino.bat`. The app opens at http://127.0.0.1:8791 and only accepts connections from your own computer.

To build a stand-alone `3Dino.exe`, run `python build_exe.py`. Keep the exe in this folder, or make a shortcut to it. It adds a tray icon with Open, Update catalog and Quit. Build tools stay in `_build`.

Labels start from cleaned-up file names. A `labels.json` beside the program can add your own titles, factions and categories per kit.

**Send to Blender** is optional and needs a separate bridge to a running Blender, which is not part of this repo.

## Good to know

- Ctrl+Z undoes and Ctrl+Y redoes in the kitbash builder, the whole-kit view, and for print list changes, favourites, marks and edits. Text boxes keep their own undo. Deleting a saved item cannot be undone.
- Printer sizes and miniature heights are typical values, marked in the app when they could not be confirmed. Check them against your own printer.
- Your catalog, renders and settings stay in `data/`, which is never part of this repo.

## How it is built

| Part | File | What it does |
|---|---|---|
| Scan | `pipeline/scan.py` | Reads archives and renders each unique file once |
| Render | `pipeline/blender_worker.py` | Headless Blender on a factory scene |
| Slicer files | `slicerfmt.py`, `pipeline/slicer_models.py`, `pipeline/slicer_previews.py` | Decodes slicer formats into meshes and previews |
| Tags | `pipeline/finalize.py` | Part tags, supports, duplicates, covers and search text |
| Sizes | `pipeline/scale_fix.py` | Suggests a size for files in the wrong units. Applied only when you ask for it |
| Similar | `pipeline/similar.py` | Shape index for More like this |
| App | `app/server.py`, `app/collection.py`, `app/hobby.py`, `app/static/` | Python standard library and numpy, with three.js for 3D |
| Program | `launcher.py`, `build_exe.py` | Tray icon, update window and exe build |
| Group website | `web/` | FastAPI server, users, uploads, wishlists and price checks. See [docs/](docs/README.md) |

## Licence and legal

3Dino is under the [MIT licence](LICENSE). Third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

No 3D models are included. Only use files you have the right to use.

This is an unofficial fan project. It is not affiliated with or endorsed by Games Workshop, Elegoo or any other company. Warhammer, Space Marine and related names are trademarks of their owners and appear only to describe what a model is for.
