"""Shape index for "More like this". Each model becomes a vector built from its six renders: silhouettes of every view,
surface detail of the angled view, and its proportions. Only new models are processed. Writes data/similar.npz."""
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *

OUT = DATA / "similar.npz"
S, D = 16, 32


def vector(row):
    sha, dx, dy, dz = row
    try:
        with Image.open(thumb_paths(sha)[1]) as im:
            im = im.convert("L")
            w = im.width // 3
            tiles = [im.crop(((i % 3) * w, (i // 3) * w, (i % 3 + 1) * w, (i // 3 + 1) * w)) for i in range(6)]
    except Exception:
        return None
    sil = [(np.asarray(t.resize((S, S), Image.BILINEAR), np.float32) > 40).astype(np.float32).ravel() for t in tiles]
    detail = np.asarray(tiles[0].resize((D, D), Image.BILINEAR), np.float32).ravel() / 255
    a = sorted((dx, dy, dz))
    prop = np.array([a[0] / max(a[2], 1e-6), a[1] / max(a[2], 1e-6)], np.float32)
    sv = np.concatenate(sil)
    sv /= np.linalg.norm(sv) + 1e-6
    detail = detail - detail.mean()
    detail /= np.linalg.norm(detail) + 1e-6
    v = np.concatenate([sv * 0.7, detail * 0.6, prop * 0.35])
    return (v / (np.linalg.norm(v) + 1e-6)).astype(np.float16)


def main():
    db = connect()
    rows = [(r[0], r[1], r[2], r[3]) for r in db.execute("select sha1,dx,dy,dz from meshes where error is null")]
    rows = [r for r in rows if thumb_paths(r[0])[1].exists()]
    old, oldv = [], None
    if OUT.exists():
        z = np.load(OUT)
        old, oldv = list(z["sha"]), z["vec"]
    have = {s: i for i, s in enumerate(old)}
    todo = [r for r in rows if r[0] not in have]
    print(len(rows), "models,", len(todo), "new", flush=True)
    with ThreadPoolExecutor(8) as ex:
        new = list(ex.map(vector, todo))
    keep = [(r[0], v) for r, v in zip(todo, new) if v is not None]
    live = {r[0] for r in rows}
    shas = [s for s in old if s in live] + [s for s, _ in keep]
    parts = ([oldv[[have[s] for s in old if s in live]]] if old else []) + ([np.stack([v for _, v in keep])] if keep else [])
    tmp = OUT.with_name("similar.tmp.npz")   # a half-written index would break every later update
    np.savez(tmp, sha=np.array(shas), vec=np.concatenate(parts))
    os.replace(tmp, OUT)
    print("index:", len(shas), "models", round(OUT.stat().st_size / 1e6), "MB")


if __name__ == "__main__":
    main()
