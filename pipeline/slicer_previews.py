"""Give slicer files a picture where the format stores one: .lys (preview.png) and .ctb (RLE preview).
These formats keep their mesh in proprietary form, so this is a picture of the slicer plate, not a 3D model.
.chitubox has no usable preview. Skips files already done, so it is cheap to re-run."""
import json, struct, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import numpy as np
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *


def lys_png(path):
    with open(path, "rb") as f:
        head = f.read(16)
        n = int.from_bytes(head[12:16], "little")
        table = json.loads(f.read(n))["mangoFiles"]
        e = table.get("preview.png")
        if not e:
            return None
        f.seek(16 + n + int(e["offset"]))
        b = f.read(e["size"])
    p = b.find(b"\x89PNG\r\n")
    return Image.open(BytesIO(b[p:])) if p >= 0 else None


def ctb_png(path):
    with open(path, "rb") as f:
        b = f.read(1 << 24)
    if b[:4] != bytes.fromhex("8600fd12"):
        return None
    off = struct.unpack_from("<I", b, 60)[0] or struct.unpack_from("<I", b, 72)[0]
    w, h, data, size = struct.unpack_from("<4I", b, off)
    if not (0 < w <= 2048 and 0 < h <= 2048):
        return None
    px = np.zeros((w * h, 3), np.uint8)
    i, end, o = data, data + size, 0
    while i < end and o < w * h:
        c = b[i] | b[i + 1] << 8
        i += 2
        rep = 1
        if c & 0x20:
            rep += b[i] | (b[i + 1] & 0x0F) << 8
            i += 2
        px[o:o + rep] = ((c & 0x1F) << 3, ((c >> 6) & 0x1F) << 3, ((c >> 11) & 0x1F) << 3)
        o += rep
    return Image.fromarray(px.reshape(h, w, 3))


def main():
    db = connect()
    rows = db.execute("""select f.id,f.name,f.ext,f.chain,k.source from files f join kits k on k.id=f.kit_id
                         where f.kind='slicer' and f.sha1 is null and f.ext in ('.lys','.ctb')""").fetchall()
    WORK.mkdir(exist_ok=True)
    tmp = Path(tempfile.mkdtemp(dir=WORK))
    done, failed = [], []

    def one(r):
        p = tmp / f"{r['id']}.bin"
        try:
            extract_chain(r["source"], json.loads(r["chain"]), p)
            im = lys_png(p) if r["ext"] == ".lys" else ctb_png(p)
            sha = sha1_file(p)
            if im is None:
                failed.append((r["name"], "no preview inside"))
                return
            hero = thumb_paths(sha)[0]
            hero.parent.mkdir(parents=True, exist_ok=True)
            im = im.convert("RGB")
            im.thumbnail((384, 384))
            im.save(hero, quality=82, method=4)
            done.append((sha, r["id"]))
        except Exception as ex:
            failed.append((r["name"], f"{type(ex).__name__}: {ex}"[:100]))
        finally:
            p.unlink(missing_ok=True)

    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, rows))
    db.executemany("update files set sha1=? where id=?", done)
    db.commit()
    shutil.rmtree(tmp, ignore_errors=True)
    print(len(done), "previews,", len(failed), "without", failed[:6])


if __name__ == "__main__":
    main()
