"""3Dino.exe. A double-click starts the app with a tray icon; --update refreshes the catalog."""
import ctypes, json, multiprocessing, os, subprocess, sys, threading, traceback, urllib.request, webbrowser
from pathlib import Path

APP = "3Dino"
FROZEN = getattr(sys, "frozen", False)
HERE = Path(sys.executable if FROZEN else __file__).resolve().parent
BUNDLE = Path(getattr(sys, "_MEIPASS", HERE / "app"))
if not FROZEN:   # the exe must run its own bundled code, never files that happen to lie beside it
    sys.path[:0] = [str(HERE), str(HERE / "app"), str(HERE / "pipeline")]


def box(text):
    ctypes.windll.user32.MessageBoxW(None, text, APP, 0x10)


def arg(name):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None


def is_running_here(url):
    try:
        return f"<title>{APP}" in urllib.request.urlopen(url, timeout=3).read(4000).decode("utf-8", "replace")
    except OSError:
        return False


def tray(url):
    import pystray
    from PIL import Image

    def update():
        me = [sys.executable] if FROZEN else [sys.executable, __file__]
        # Its own copy of the program, so the update keeps running if the app is closed
        subprocess.Popen(me + ["--update"], env={**os.environ, "PYINSTALLER_RESET_ENVIRONMENT": "1"})

    menu = pystray.Menu(
        pystray.MenuItem(f"Open {APP}", lambda: webbrowser.open(url), default=True),
        pystray.MenuItem("Update catalog", update),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Quit", lambda icon: icon.stop()))
    pystray.Icon(APP, Image.open(BUNDLE / "icon.ico"), APP, menu).run()


def start():
    if not (HERE / "data" / "catalog.db").exists():
        return box(f"The catalog was not found beside this program.\n\nKeep {APP}.exe in the folder with its data. "
                   "For an icon somewhere else, make a shortcut to it instead of moving it.\n\n"
                   f"First time here? Run {APP}.exe --update to build the catalog.")
    import server
    url = f"http://127.0.0.1:{server.PORT}/"
    try:
        srv = server.Server(("127.0.0.1", server.PORT), server.H)
    except OSError:
        if is_running_here(url):   # already running: just show it
            if "--no-browser" not in sys.argv:
                webbrowser.open(url)
        else:
            box(f"Port {server.PORT} is being used by another program, so {APP} cannot start.")
        return
    if sys.stdout is None:   # no console in the packaged app, so errors go to a log
        sys.stdout = sys.stderr = open(HERE / "data" / "app.log", "w", encoding="utf-8", buffering=1)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    tray(url)
    srv.shutdown()


def update():
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    lock = kernel.CreateMutexW(None, False, "3DinoCatalogUpdate")
    if ctypes.get_last_error() == 183:
        return box("The catalog is already being updated.")
    log = arg("--log")
    if log:
        sys.stdout = sys.stderr = open(log, "w", encoding="utf-8", buffering=1)
    elif FROZEN:
        kernel.AllocConsole()
        kernel.SetConsoleTitleW(f"{APP} - update catalog")
        sys.stdout = sys.stderr = open("CONOUT$", "w", encoding="utf-8", buffering=1)
        sys.stdin = open("CONIN$", encoding="utf-8")
    import scan, slicer_previews, slicer_models, finalize, scale_fix, similar
    steps = [("Finding and rendering new files", scan, ["--workers", "4"]),
             ("Reading slicer previews", slicer_previews, []),
             ("Reading slicer models", slicer_models, []),
             ("Sorting and labelling", finalize, []),
             ("Checking sizes", scale_fix, []),
             ("Building More like this", similar, [])]
    failed = []
    for title, module, args in steps:
        print(f"\n== {title}", flush=True)
        sys.argv = [module.__name__, *args]
        try:
            module.main()
        except (Exception, SystemExit):
            traceback.print_exc()
            failed.append(title)
    print("\nFinished with problems in: " + ", ".join(failed) if failed else "\nCatalog updated.", flush=True)
    if not log:
        input("Press Enter to close this window.")
    return lock


def selftest(out):
    """Writes what the packaged program can see, for checking a fresh build."""
    import mmcore, scan, server
    from concurrent.futures import ProcessPoolExecutor
    sys.path.insert(0, str(mmcore.ROOT.parent))
    try:
        from claude_tools.bridge import Blender
        bridge = Blender.__name__
    except ImportError:
        bridge = None
    with ProcessPoolExecutor(2) as ex:
        hashes = list(ex.map(mmcore.sha1_file, [mmcore.ROOT / "labels.json"] * 2))
    Path(out).write_text(json.dumps({
        "root": str(mmcore.ROOT), "library": mmcore.LIB.is_dir(), "catalog": mmcore.DB.is_file(),
        "index_html": (server.STATIC / "index.html").is_file(), "three": (server.STATIC / "vendor").is_dir(),
        "blender_worker": (scan.HERE / "blender_worker.py").is_file(), "blender": os.path.isfile(mmcore.BLENDER),
        "bridge": bridge, "worker_processes": len(set(hashes)) == 1}, indent=1), encoding="utf-8")


def main():
    multiprocessing.freeze_support()
    try:
        if "--selftest" in sys.argv:
            selftest(arg("--selftest"))
        elif "--update" in sys.argv:
            update()
        else:
            start()
    except Exception:
        box(traceback.format_exc()[-1500:])


if __name__ == "__main__":
    main()
