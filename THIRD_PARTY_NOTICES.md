# Third-party software

3Dino itself is under the MIT licence in `LICENSE`. It uses these projects, which keep their own licences.

| Project | Used for | Licence | Where |
|---|---|---|---|
| [three.js](https://threejs.org) | 3D views | MIT | Included in `app/static/vendor`, with its notice in `three.LICENSE` |
| [NumPy](https://numpy.org) | Mesh handling | BSD 3-Clause | Installed separately, included in the built exe |
| [Pillow](https://python-pillow.org) | Thumbnails and the tray icon | MIT-CMU | Installed separately, included in the built exe |
| [pystray](https://github.com/moses-palmer/pystray) | Tray icon | LGPL-3.0 | Installed separately, included in the built exe |
| [PyInstaller](https://pyinstaller.org) | Building the exe | GPL-2.0 with a bootloader exception | Build tool only |
| [Blender](https://www.blender.org) | Rendering previews | GPL-3.0 | Installed separately, run as its own program |

Anyone sharing a built exe must pass on the notices above. The exe contains pystray, so its source must stay available: https://github.com/moses-palmer/pystray
