"""Build or update the catalog from 3D_Printstuff. Safe to stop and re-run: finished kits are skipped.
  python scan.py [--workers 4] [--limit N] [--match text]
Source files are only read. Rendering runs in separate headless Blender processes on a factory scene,
restarted every chunk so memory cannot build up, at below-normal priority so the PC stays usable."""
import argparse, ctypes, json, os, shutil, subprocess, sys, time, traceback
from concurrent.futures import ProcessPoolExecutor, as_completed, ThreadPoolExecutor
from pathlib import Path
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *

CHUNK_N, CHUNK_BYTES = 40, 3_000_000_000
MIN_FREE_RAM = 6 << 30
HERE = Path(__file__).resolve().parent
VIEWS = ["hero", "front", "back", "left", "right", "top"]


def log(*a):
    line = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    print(line, flush=True)
    with open(DATA / "pipeline.log", "a", encoding="utf-8") as f:
        f.write(line + "\n")


def free_ram():
    class M(ctypes.Structure):
        _fields_ = [("l", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (n, ctypes.c_ulonglong) for n in ("tp", "ap", "tf", "af", "tv", "av", "ax")]
    m = M()
    m.l = ctypes.sizeof(M)
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
    return m.ap


def discover(db, allow_removal=False):
    """Register every archive and loose model in the library."""
    if not LIB.is_dir():   # a renamed folder or a typo in config.json must not look like an empty library
        raise SystemExit(f"The library folder was not found: {LIB}\nNothing was changed.")
    known = {r["source"]: r for r in db.execute("select * from kits")}
    found = []
    unreadable = []
    for root, dirs, files in os.walk(LIB, onerror=unreadable.append):
        for f in files:
            p = Path(root) / f
            ext = p.suffix.lower()
            if ext in ARCH_EXT or ext in MESH_EXT or ext in SLICER_EXT:
                found.append(p)
    seen = set()
    for p in found:
        rel = p.relative_to(LIB).as_posix()
        seen.add(rel)
        st = p.stat()
        kind = p.suffix.lower().lstrip(".") if p.suffix.lower() in ARCH_EXT else "file"
        old = known.get(rel)
        if old is None:
            db.execute("insert into kits(source,kind,bytes,mtime,folder) values(?,?,?,?,?)",
                       (rel, kind, st.st_size, st.st_mtime, rel.split("/")[0]))
        elif old["bytes"] != st.st_size or old["mtime"] != st.st_mtime:
            db.execute("update kits set bytes=?,mtime=?,sha1=null,dup_of=null,state='pending',error=null where id=?",
                       (st.st_size, st.st_mtime, old["id"]))
    gone = [r["id"] for s, r in known.items() if s not in seen and r["kind"] != "group"]  # groups have no file
    held = len(known) > 20 and len(gone) > len(known) / 2 and not allow_removal
    if unreadable or held:   # a drive that is offline looks just like deleted files, so keep the catalog as it is
        log(f"{len(gone)} sources seem to be gone, but the catalog keeps them: "
            + ("part of the library could not be read" if unreadable else "that is over half the library. Use --allow-removal if you meant it"))
        gone = []
    for k in gone:
        db.execute("delete from files where kit_id=?", (k,))
        db.execute("delete from kits where id=?", (k,))
    db.commit()
    log(f"discovered {len(found)} sources, {len(gone)} removed")


def rank(source):
    """Which copy counts as the original: sorted folders first, then New Stuff, then _duplicates."""
    top = source.split("/")[0]
    return (2 if top == "_duplicates" else 1 if top == "New Stuff" else 0, len(source), source)


def mark_copies(db):
    """Byte-identical archives/files are only processed once. Same name alone means nothing here."""
    rows = db.execute("select id,source,bytes,sha1 from kits where kind!='group'").fetchall()
    by = {}
    for r in rows:
        by.setdefault(r["bytes"], []).append(r)
    need = [r for g in by.values() if len(g) > 1 for r in g if not r["sha1"]]
    log(f"hashing {len(need)} same-sized sources")
    with ThreadPoolExecutor(6) as ex:
        hs = list(ex.map(lambda r: sha1_file(LIB / r["source"]), need))
    for r, h in zip(need, hs):
        db.execute("update kits set sha1=? where id=?", (h, r["id"]))
    db.commit()
    groups = {}
    for r in db.execute("select id,source,sha1 from kits where sha1 is not null"):
        groups.setdefault(r["sha1"], []).append(r)
    n = 0
    for g in groups.values():
        g.sort(key=lambda r: rank(r["source"]))
        for r in g[1:]:
            db.execute("update kits set dup_of=?,state='copy' where id=?", (g[0]["id"], r["id"]))
            db.execute("delete from files where kit_id=?", (r["id"],))
            n += 1
    db.commit()
    log(f"{n} sources are byte-identical copies")


def save_thumbs(sha, wd):
    hero, sheet = thumb_paths(sha)
    hero.parent.mkdir(parents=True, exist_ok=True)
    ims = [Image.open(Path(wd) / f"{sha}_{v}.png").convert("RGB") for v in VIEWS]
    ims[0].resize((384, 384), Image.LANCZOS).save(hero, quality=82, method=4)
    w = ims[0].width
    s = Image.new("RGB", (w * 3, w * 2))
    for i, im in enumerate(ims):
        s.paste(im, ((i % 3) * w, (i // 3) * w))
    s.save(sheet, quality=80, method=4)
    for im in ims:
        im.close()
    for v in VIEWS:
        (Path(wd) / f"{sha}_{v}.png").unlink(missing_ok=True)


def run_blender(items, wd):
    """Render items, surviving a crash on any single model. Returns {sha: result}."""
    results, left, n = {}, list(items), 0
    while left:
        while free_ram() < MIN_FREE_RAM:
            time.sleep(10)
        n += 1
        job = Path(wd) / f"job{n}.json"
        job.write_text(json.dumps({"out_dir": str(wd), "size": 512, "items": left}), encoding="utf-8")
        res = Path(str(job) + ".result.json")
        crashed = None
        try:
            subprocess.run([BLENDER, "--background", "--factory-startup", "--python",
                            str(HERE / "blender_worker.py"), "--", str(job)], capture_output=True,
                           timeout=2400, creationflags=subprocess.BELOW_NORMAL_PRIORITY_CLASS)
        except subprocess.TimeoutExpired:
            crashed = "timeout"
        got = json.loads(res.read_text(encoding="utf-8")) if res.exists() else {}
        results.update(got)
        left = [i for i in left if i["id"] not in results]
        if left:  # the first unfinished item is what stopped Blender
            results[left[0]["id"]] = {"error": f"blender died on this file ({crashed or 'crash'})"}
            left = left[1:]
    return results


def flush(db, batch, wd):
    if not batch:
        return
    res = run_blender(batch, wd)
    for it in batch:
        r = res.get(it["id"], {"error": "no result"})
        err = r.get("error")
        if not err:
            try:
                save_thumbs(it["id"], wd)
            except Exception as ex:
                err = f"thumbnail: {ex}"
        db.execute("insert or replace into meshes values(?,?,?,?,?,?,?,?,?,?,?)",
                   (it["id"], r.get("tris"), r.get("verts"), r.get("dx"), r.get("dy"), r.get("dz"), r.get("area"),
                    r.get("volume"), r.get("shells"), r.get("open_edges"), err))
        if it.get("temp"):
            Path(it["path"]).unlink(missing_ok=True)
    db.commit()
    batch.clear()


def process_kit(kid):
    db = connect()
    kit = db.execute("select * from kits where id=?", (kid,)).fetchone()
    t0 = time.time()
    wd = WORK / f"k{kid}"
    shutil.rmtree(wd, ignore_errors=True)
    wd.mkdir(parents=True)
    old_ids = dict(db.execute("select chain,id from files where kit_id=?", (kid,)).fetchall())   # print lists refer to these
    db.execute("delete from files where kit_id=?", (kid,))
    if kit["origin"]:  # a loose file that lives in a review group
        db.execute("delete from files where name=? and kit_id=(select id from kits where source=?)",
                   (kit["source"].rsplit("/", 1)[-1], kit["origin"]))
    db.execute("delete from kit_images where kit_id=?", (kid,))
    db.commit()
    src = LIB / kit["source"]
    warn, batch, seen, rows = [], [], set(), []
    size = n = imgs = 0
    try:
        if kit["kind"] == "file":
            e = Entry([], src.stat().st_size, None)
            e.name, e.ext = src.name, src.suffix.lower()
            entries = [e]
        else:
            entries = iter_archive(src, [], wd, warn)
        for e in entries:
            n += 1
            inner = e.chain[-1].replace("\\", "/") if e.chain else ""
            d = "/".join(x.replace("\\", "/") for x in e.chain[:-1])
            if "/" in inner:
                d = (d + "/" if d else "") + inner.rsplit("/", 1)[0]
            try:
                if e.ext in IMG_EXT:
                    if imgs < 8 and e.size > 15000:
                        t = wd / f"i{n}{e.ext}"
                        e.save(t)
                        out = KITIMG / f"{kid}_{imgs}.webp"
                        with Image.open(t) as im:
                            im = im.convert("RGB")
                            im.thumbnail((1000, 1000))
                            im.save(out, quality=80)
                        t.unlink()
                        db.execute("insert into kit_images values(?,?)", (kid, out.name))
                        imgs += 1
                elif e.ext in SLICER_EXT:
                    rows.append((kid, json.dumps(e.chain), e.name, d, e.ext, e.size, None, "slicer"))
                else:
                    temp = kit["kind"] != "file"
                    p = wd / f"m{n}{e.ext}" if temp else src
                    if temp:
                        e.save(p)
                    sha = sha1_file(p)
                    rows.append((kid, json.dumps(e.chain), e.name, d, e.ext, e.size, sha, "mesh"))
                    if sha in seen or db.execute("select 1 from meshes where sha1=?", (sha,)).fetchone():
                        if temp:
                            p.unlink()
                        continue
                    seen.add(sha)
                    job = {"id": sha, "path": str(p), "ext": e.ext, "temp": temp}
                    if e.ext == ".3mf":
                        q = wd / f"m{n}.stl"
                        convert_3mf(p, q)
                        if temp:
                            p.unlink()
                        job.update(path=str(q), ext=".stl", temp=True)
                    elif e.ext == ".stl" and (true := stl_true_count(p)):
                        q = wd / f"r{n}.stl"
                        repair_stl(p, q, true)
                        if temp:
                            p.unlink()
                        job.update(path=str(q), temp=True)
                        warn.append(f"{e.name}: wrong triangle count in file header, repaired for preview")
                    elif e.ext == ".blend":
                        CONVERTED.mkdir(exist_ok=True)
                        job["export"] = str(CONVERTED / f"{sha}.stl")
                    batch.append(job)
                    size += e.size
                    if len(batch) >= CHUNK_N or size >= CHUNK_BYTES:
                        flush(db, batch, wd)
                        size = 0
            except Exception as ex:
                warn.append(f"{e.name}: {type(ex).__name__}: {ex}"[:200])
        flush(db, batch, wd)
        db.executemany("insert into files(id,kit_id,chain,name,dir,ext,bytes,sha1,kind) values(?,?,?,?,?,?,?,?,?)",
                       [(old_ids.get(r[1]), *r) for r in rows])
        err = "; ".join(warn)[:1500] or None
        db.execute("update kits set state='done',error=? where id=?", (err, kid))
        db.commit()
    except Exception as ex:
        db.execute("update kits set state='error',error=? where id=?", (f"{type(ex).__name__}: {ex}"[:500], kid))
        db.commit()
        log("ERROR", kit["source"], traceback.format_exc()[-300:])
    finally:
        shutil.rmtree(wd, ignore_errors=True)
        db.close()
    return kit["source"], len(rows), time.time() - t0, len(warn)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--match", default="")
    ap.add_argument("--allow-removal", action="store_true", help="accept that over half of the library is gone")
    a = ap.parse_args()
    for d in (DATA, THUMBS, KITIMG, WORK):
        d.mkdir(parents=True, exist_ok=True)
    db = connect()
    discover(db, a.allow_removal)
    mark_copies(db)
    todo = db.execute("select id,source from kits where state in('pending','error') order by bytes desc").fetchall()
    todo = [r["id"] for r in todo if a.match.lower() in r["source"].lower()]
    if a.limit:
        todo = todo[:a.limit]
    db.close()
    log(f"processing {len(todo)} sources with {a.workers} workers")
    t0, done = time.time(), 0
    with ProcessPoolExecutor(a.workers) as ex:
        for f in as_completed([ex.submit(process_kit, k) for k in todo]):
            done += 1
            s, n, t, w = f.result()
            log(f"[{done}/{len(todo)}] {s}: {n} files, {t:.0f}s" + (f", {w} warnings" if w else ""))
    log(f"finished in {(time.time() - t0) / 60:.1f} min")


if __name__ == "__main__":
    main()
