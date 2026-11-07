"""Builds 3Dino.exe from the source in this folder. Run: python build_exe.py
Build tools stay in _build, so the normal Python install is not touched."""
import shutil, subprocess, sys, venv
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BUILD = ROOT / "_build"
PY = BUILD / "venv" / "Scripts" / "python.exe"
NAME = "3Dino"

if not PY.exists():
    venv.create(BUILD / "venv", with_pip=True)
    subprocess.run([PY, "-m", "pip", "install", "--quiet", "pyinstaller==6.22.3", "pystray==0.19.5", "numpy", "pillow"], check=True)

subprocess.run([PY, "-m", "PyInstaller", "--noconfirm", "--onefile", "--windowed", "--name", NAME,
                "--icon", ROOT / "app" / "icon.ico",
                "--paths", ROOT, "--paths", ROOT / "app", "--paths", ROOT / "pipeline",
                "--add-data", f"{ROOT / 'app' / 'static'};static",
                "--add-data", f"{ROOT / 'app' / 'icon.ico'};.",
                "--add-data", f"{ROOT / 'pipeline' / 'blender_worker.py'};.",
                "--hidden-import", "pystray._win32",
                "--exclude-module", "tkinter",
                "--distpath", BUILD / "dist", "--workpath", BUILD / "work", "--specpath", BUILD,
                ROOT / "launcher.py"], check=True)
try:
    shutil.copy2(BUILD / "dist" / f"{NAME}.exe", ROOT / f"{NAME}.exe")
except PermissionError:
    sys.exit(f"{NAME}.exe is running. Quit it from the tray icon, then build again.")
print("Built", ROOT / f"{NAME}.exe")
