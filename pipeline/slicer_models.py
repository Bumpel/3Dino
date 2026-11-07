"""Turn slicer files into models: decode the mesh (slicerfmt), then measure and render it like any other model.
Files already done are skipped. Source files are only read. Supports are left out, the model itself is shown."""
import json, sys, tempfile, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *
import slicerfmt
import scan

CHUNK, CHUNK_TRIS = 6, 6_000_000


def worker(rows, out):
    db = connect()
    wd = Path(tempfile.mkdtemp(dir=WORK))
    batch, tris = [], 0
    for r in rows:
        raw = wd / f"s{r['id']}{r['ext']}"
        stl = wd / f"s{r['id']}.stl"
        try:
            extract_chain(r["source"], json.loads(r["chain"]), raw)
            sha = sha1_file(raw)
            db.execute("update files set sha1=? where id=?", (sha, r["id"]))
            db.commit()
            if db.execute("select 1 from meshes where sha1=? and error is null", (sha,)).fetchone():
                out["done"] += 1
                continue
            n, t = slicerfmt.slicer_to_stl(raw, r["ext"], stl)
            batch.append({"id": sha, "path": str(stl), "ext": ".stl", "temp": True})
            tris += t
            out["models"] += n
            out["done"] += 1
            if len(batch) >= CHUNK or tris >= CHUNK_TRIS:
                scan.flush(db, batch, wd)
                tris = 0
        except Exception as ex:
            out["failed"].append(f"{r['name']}: {type(ex).__name__}: {ex}"[:140])
        finally:
            raw.unlink(missing_ok=True)
    scan.flush(db, batch, wd)
    shutil.rmtree(wd, ignore_errors=True)
    db.close()


def main():
    WORK.mkdir(exist_ok=True)
    db = connect()
    rows = [dict(r) for r in db.execute("""select f.id,f.name,f.ext,f.chain,f.sha1,k.source from files f join kits k on k.id=f.kit_id
        left join meshes m on m.sha1=f.sha1 where f.kind='slicer' and f.ext in ('.lys','.chitubox','.ctb')
        and (m.sha1 is null or m.error is not null) order by f.bytes desc""")]
    db.close()
    print(len(rows), "slicer files to decode", flush=True)
    out = {"done": 0, "models": 0, "failed": []}
    groups = [rows[i::4] for i in range(4)]
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(lambda g: worker(g, out), groups))
    for f in CACHE.glob("arc_*"):
        f.unlink(missing_ok=True)
    print(out["done"], "files done,", out["models"], "models decoded,", len(out["failed"]), "failed")
    for f in out["failed"][:12]:
        print(" ", f)


if __name__ == "__main__":
    main()
