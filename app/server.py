"""3Dino local server. Standard library only (plus numpy for piece colouring).
Binds to 127.0.0.1, serves the catalog, thumbnails and meshes, and exports print jobs."""
import json, mimetypes, os, re, shutil, sys, threading, time, urllib.parse, uuid, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *
import slicerfmt
sys.path.insert(0, str(Path(__file__).resolve().parent))
import collection
import hobby

PORT = int(sys.argv[sys.argv.index("--port") + 1]) if "--port" in sys.argv else int(os.environ.get("MODEL_MANAGER_PORT", 8791))
STATIC = Path(__file__).resolve().parent / "static"
MESHCACHE = CACHE / "mesh"
CACHE_LIMIT = 20 << 30
JOBS = {}
_mesh_locks = {}
_mesh_guard = threading.Lock()

MODEL_COLS = """f.id,f.kit_id,f.name,f.title,f.dir,f.ext,f.bytes,f.sha1,f.kind,f.part,f.support,f.tags,f.dup_of,f.checked,
  k.title kit_title,k.category,k.faction,k.scale,k.source,k.unit,k.utype,k.era,k.armour,f.base_mm,m.tris,m.dx,m.dy,m.dz,m.volume,m.shells,m.open_edges,m.error,
  g.key is not null flagged,g.note flag_note,g.suggested flag_part,s.factor scale_factor,s.why scale_why,s.to_mm scale_to,
  c.favourite,c.printed,c.painted,c.qty,c.note my_note,
  (select ph.file from photos ph where ph.key=coalesce(f.sha1,k.source||'|'||f.chain) order by ph.id limit 1) photo"""
FLAG_KEY = "coalesce(f.sha1,k.source||'|'||f.chain)"
MODEL_FROM = f"""files f join kits k on k.id=f.kit_id left join meshes m on m.sha1=f.sha1
  left join flags g on g.key={FLAG_KEY} and g.status='open' left join scale_fixes s on s.sha1=f.sha1 left join marks c on c.key={FLAG_KEY}"""
SORTS = {"name": "lower(f.title)", "size": "m.dz desc", "new": "f.id desc", "tris": "m.tris desc", "volume": "m.volume desc"}
KIT_SORTS = {"name": "lower(k.title)", "parts": "parts desc", "new": "k.mtime desc", "size": "k.bytes desc"}


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


def terms(q):
    return [t for t in re.split(r"\s+", (q or "").lower().strip()) if t]


def model_where(p):
    w, a = ["k.dup_of is null"], []
    if p.get("copies") != "1":
        w.append("f.dup_of is null")
    for t in terms(p.get("q")):
        w.append("f.search like ?")
        a.append(f"%{t}%")
    for col, key in (("k.category", "category"), ("k.faction", "faction"), ("k.scale", "scale"), ("f.part", "part"),
                     ("k.folder", "folder"), ("k.utype", "utype"), ("k.era", "era"), ("f.base_mm", "base")):
        if p.get(key):
            if p[key] == "(none)":
                w.append(f"{col} is null")
            else:
                w.append(f"{col}=?")
                a.append(p[key])
    if p.get("armour"):
        w.append("k.armour like ?")
        a.append(f"%{p['armour']}%")
    if p.get("support"):
        if p["support"] == "(unknown)":
            w.append("f.support is null")
        else:
            w.append("f.support=?")
            a.append(p["support"])
    if p.get("checked") == "Flagged by you":
        w.append("g.key is not null")
    elif p.get("checked") == "Still uncertain":
        w.append("f.tags like '%uncertain%'")
    elif p.get("checked"):
        w.append("f.checked=?")
        a.append(1 if p["checked"] == "Checked by eye" else 0)
    mine = {"Favourites": "c.favourite=1", "Printed": "c.printed=1", "Painted": "c.painted=1",
            "Printed, not painted": "c.printed=1 and coalesce(c.painted,0)=0", "Not printed yet": "coalesce(c.printed,0)=0"}
    if p.get("mine") in mine:
        w.append(mine[p["mine"]])
    if p.get("printable"):
        w.append("(f.tags is null or f.tags not like '%do not print%')")
    if p.get("kit"):
        w.append("f.kit_id=?")
        a.append(int(p["kit"]))
    if p.get("kind"):
        w.append("f.kind=?")
        a.append(p["kind"])
    return " and ".join(w), a


def list_models(db, p):
    w, a = model_where(p)
    order = SORTS.get(p.get("sort"), SORTS["name"])
    lim, off = min(int(p.get("limit", 120)), 2000), int(p.get("offset", 0))
    total = db.execute(f"select count(*) from {MODEL_FROM} where {w}", a).fetchone()[0]
    items = rows(db.execute(f"select {MODEL_COLS} from {MODEL_FROM} where {w} order by {order} limit ? offset ?", a + [lim, off]))
    return {"total": total, "items": items}


def list_kits(db, p):
    w, a = ["k.dup_of is null", "k.state in ('done','error')",
            "exists(select 1 from files x where x.kit_id=k.id)"], []
    for t in terms(p.get("q")):
        w.append("(k.search like ? or exists(select 1 from files x where x.kit_id=k.id and x.search like ?))")
        a += [f"%{t}%", f"%{t}%"]
    if p.get("armour"):
        w.append("k.armour like ?")
        a.append(f"%{p['armour']}%")
    if p.get("base"):
        w.append("exists(select 1 from files x where x.kit_id=k.id and x.base_mm=?)")
        a.append(p["base"])
    for col, key in (("k.category", "category"), ("k.faction", "faction"), ("k.scale", "scale"), ("k.folder", "folder"),
                     ("k.utype", "utype"), ("k.era", "era")):
        if p.get(key):
            if p[key] == "(none)":
                w.append(f"{col} is null")
            else:
                w.append(f"{col}=?")
                a.append(p[key])
    if p.get("part"):
        w.append("exists(select 1 from files x where x.kit_id=k.id and x.part=?)")
        a.append(p["part"])
    kmine = {"Favourites": "c.favourite=1", "Printed": "c.printed=1", "Painted": "c.painted=1",
             "Printed, not painted": "c.printed=1 and coalesce(c.painted,0)=0"}
    if p.get("mine") in kmine:
        w.append(f"""exists(select 1 from files f join marks c on c.key=coalesce(f.sha1,k.source||'|'||f.chain)
                     where f.kit_id=k.id and {kmine[p["mine"]]})""")
    if p.get("checked") == "Still uncertain":
        w.append("exists(select 1 from files x where x.kit_id=k.id and x.tags like '%uncertain%')")
    elif p.get("checked") == "Flagged by you":
        w.append("""exists(select 1 from files f join flags g on g.key=coalesce(f.sha1,k.source||'|'||f.chain)
                    and g.status='open' where f.kit_id=k.id)""")
    elif p.get("checked"):
        w.append("exists(select 1 from files x where x.kit_id=k.id and x.checked=?)")
        a.append(1 if p["checked"] == "Checked by eye" else 0)
    if p.get("support") in ("presupported", "unsupported"):
        w.append("exists(select 1 from files x where x.kit_id=k.id and x.support=?)")
        a.append(p["support"])
    ws = " and ".join(w)
    order = KIT_SORTS.get(p.get("sort"), KIT_SORTS["name"])
    lim, off = min(int(p.get("limit", 120)), 2000), int(p.get("offset", 0))
    total = db.execute(f"select count(*) from kits k where {ws}", a).fetchone()[0]
    items = rows(db.execute(f"""select k.id,k.title,k.category,k.faction,k.scale,k.cover,k.bytes,k.source,k.folder,k.error,k.reviewed,
        (select count(*) from files f where f.kit_id=k.id) parts,
        (select count(*) from files f where f.kit_id=k.id and f.kind='slicer') slicer,
        (select count(*) from files f join marks c on c.key=coalesce(f.sha1,k.source||'|'||f.chain) where f.kit_id=k.id and c.printed=1) printed_n,
        (select count(*) from files f join marks c on c.key=coalesce(f.sha1,k.source||'|'||f.chain) where f.kit_id=k.id and c.favourite=1) fav_n,
        (select min(file) from kit_images i where i.kit_id=k.id) image
        from kits k where {ws} order by {order} limit ? offset ?""", a + [lim, off]))
    return {"total": total, "items": items}


def armour_facet(db):
    c = {}
    for r in db.execute("select armour,count(*) from kits where armour is not null and dup_of is null group by 1"):
        for a in r[0].split(", "):
            c[a] = c.get(a, 0) + r[1]
    return [{"v": k, "n": c[k]} for k in sorted(c)]


def army(db):
    """Printed and painted models per faction, for the My army page."""
    return rows(db.execute("""select coalesce(k.faction,'Unknown') faction,count(*) models,sum(c.qty) copies,sum(c.painted) painted,
        sum(case when c.painted=1 then c.qty else 0 end) painted_copies
        from marks c join files f on c.key=coalesce(f.sha1,(select source from kits x where x.id=f.kit_id)||'|'||f.chain)
        join kits k on k.id=f.kit_id where c.printed=1 and f.dup_of is null group by 1 order by 3 desc"""))


def facets(db):
    def g(sql):
        return [{"v": r[0], "n": r[1]} for r in db.execute(sql)]
    base = "from files f join kits k on k.id=f.kit_id where k.dup_of is null and f.dup_of is null"
    return {
        "category": g(f"select coalesce(k.category,'(none)') v,count(*) n {base} group by 1 order by 2 desc"),
        "faction": g(f"select coalesce(k.faction,'(none)') v,count(*) n {base} group by 1 order by 2 desc"),
        "scale": g(f"select coalesce(k.scale,'(none)') v,count(*) n {base} group by 1 order by 2 desc"),
        "part": g(f"select coalesce(f.part,'(none)') v,count(*) n {base} group by 1 order by 2 desc"),
        "support": g(f"select coalesce(f.support,'(unknown)') v,count(*) n {base} group by 1 order by 2 desc"),
        "folder": g(f"select k.folder v,count(*) n {base} group by 1 order by 2 desc"),
        "utype": g(f"select k.utype v,count(*) n {base} and k.utype is not null group by 1 order by 2 desc"),
        "era": g(f"select k.era v,count(*) n {base} and k.era is not null group by 1 order by 2 desc"),
        "base": g(f"select f.base_mm v,count(*) n {base} and f.base_mm is not null group by 1 order by cast(f.base_mm as integer)"),
        "armour": armour_facet(db),
        "mine": [{"v": v, "n": db.execute(f"select count(*) from marks c where {q}").fetchone()[0]} for v, q in (
            ("Favourites", "c.favourite=1"), ("Printed", "c.printed=1"), ("Painted", "c.painted=1"),
            ("Printed, not painted", "c.printed=1 and c.painted=0"))] + [{"v": "Not printed yet", "n": 0}],
        "copies_printed": db.execute("select coalesce(sum(qty),0) from marks where printed=1").fetchone()[0],
        "checked": g(f"select case when f.checked=1 then 'Checked by eye' else 'Not checked yet' end v,count(*) n {base} group by 1 order by 1")
                   + [{"v": "Still uncertain", "n": db.execute(f"select count(*) {base} and f.tags like '%uncertain%'").fetchone()[0]},
                      {"v": "Flagged by you", "n": db.execute("select count(*) from flags where status='open'").fetchone()[0]}],
        "totals": dict(db.execute(f"""select count(*) models,count(distinct f.kit_id) kits,
            sum(f.kind='slicer') slicer {base}""").fetchone()),
        "scan": rows(db.execute("select state,count(*) n from kits group by state")),
    }


def kit_detail(db, kid):
    k = db.execute("select * from kits where id=?", (kid,)).fetchone()
    if not k:
        return None
    d = dict(k)
    d.pop("search", None)
    d["images"] = [r[0] for r in db.execute("select file from kit_images where kit_id=? order by file", (kid,))]
    d["copies"] = rows(db.execute("select source from kits where dup_of=?", (kid,)))
    d["gaps"] = hobby.kit_check(db, kid)
    d["models"] = rows(db.execute(f"select {MODEL_COLS} from {MODEL_FROM} where f.kit_id=? order by f.dir,lower(f.title)", (kid,)))
    return d


def model_detail(db, fid):
    r = db.execute(f"select {MODEL_COLS},f.chain,m.verts,m.area,k.source from {MODEL_FROM} where f.id=?", (fid,)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["same_file"] = rows(db.execute("""select f.id,f.name,f.dir,k.title kit_title,k.id kit_id,k.source from files f
        join kits k on k.id=f.kit_id where f.sha1=? and f.id!=?""", (r["sha1"], fid))) if r["sha1"] else []
    # same filename, different content: exactly what must not be merged
    d["versions"] = collection.versions(db, fid, MODEL_COLS, MODEL_FROM)
    d["log"] = hobby.model_log(db, fid)
    d["photos"] = [x[0] for x in db.execute("select file from photos where key=? order by id", (collection.file_key(db, fid),))]
    d["recipe"] = hobby.model_recipes(db, fid, r["faction"])
    d["all_recipes"] = [dict(x) for x in db.execute("select id,name from recipes order by name")]
    d["same_name"] = rows(db.execute("""select f.id,f.name,k.title kit_title from files f join kits k on k.id=f.kit_id
        where lower(f.name)=lower(?) and f.sha1!=? and f.dup_of is null limit 12""",
                                     (r["name"], r["sha1"] or "")))
    return d


def trim_cache():
    """Keep the cache under its limit. Other threads may be writing here, so files can vanish while we look."""
    fs = []
    for p in list(MESHCACHE.glob("*")) + list(CACHE.glob("arc_*")):
        if p.suffix in (".part", ".conv", ".fix"):
            continue
        try:
            st = p.stat()
        except OSError:
            continue
        fs.append((st.st_atime, st.st_size, p))
    fs.sort(key=lambda x: x[0])
    total = sum(f[1] for f in fs)
    while total > CACHE_LIMIT and len(fs) > 1:
        _, size, f = fs.pop(0)
        total -= size
        f.unlink(missing_ok=True)


def mesh_file(db, fid):
    """Return a local file for the viewer. Archives are only read, the result is cached by content hash."""
    r = db.execute("select f.*,k.source from files f join kits k on k.id=f.kit_id where f.id=?", (fid,)).fetchone()
    slicer = r and r["kind"] == "slicer" and r["ext"] in (".lys", ".chitubox", ".ctb")
    if not r or (r["kind"] != "mesh" and not slicer):
        return None, None
    ext = r["ext"]
    if ext == ".blend":
        return CONVERTED / f"{r['sha1']}.stl", ".stl"
    chain = json.loads(r["chain"])
    if not chain and ext == ".obj":
        return LIB / r["source"], ext
    if not chain and ext == ".stl" and not stl_true_count(LIB / r["source"]) and not stl_is_text(LIB / r["source"]):
        return LIB / r["source"], ext
    fmt = ".obj" if ext == ".obj" else ".stl"
    MESHCACHE.mkdir(parents=True, exist_ok=True)
    out = MESHCACHE / f"{r['sha1']}{fmt}"
    with _mesh_guard:
        lock = _mesh_locks.setdefault(r["sha1"], threading.Lock())
    with lock:
        if not out.exists():
            t = MESHCACHE / f"{uuid.uuid4().hex}.part"
            try:
                extract_chain(r["source"], chain, t)
                if ext == ".3mf":
                    q = t.with_suffix(".conv")
                    convert_3mf(t, q)
                    t.unlink()
                    t = q
                elif slicer:
                    q = t.with_suffix(".conv")
                    slicerfmt.slicer_to_stl(t, ext, q)
                    t.unlink()
                    t = q
                elif ext == ".stl" and (true := stl_true_count(t)):
                    q = t.with_suffix(".fix")
                    repair_stl(t, q, true)
                    t.unlink()
                    t = q
                elif ext == ".stl" and stl_is_text(t):
                    q = t.with_suffix(".conv")
                    text_stl_to_binary(t, q)
                    t.unlink()
                    t = q
                t.replace(out)
            finally:
                t.unlink(missing_ok=True)
            trim_cache()
    return out, fmt


def lite_mesh(path, sha, target):
    """A lighter copy of a binary STL for scenes with many parts, kept in the cache like any other mesh."""
    out = MESHCACHE / f"{sha}.lite{target}.stl"
    with _mesh_guard:
        lock = _mesh_locks.setdefault(f"{sha}{target}", threading.Lock())
    with lock:
        if not out.exists():
            t = MESHCACHE / f"{uuid.uuid4().hex}.part"
            try:
                lite_stl(path, t, target)
                t.replace(out)
            finally:
                t.unlink(missing_ok=True)
    return out


def piece_labels(path):
    """Label each triangle of an STL with its connected piece, biggest piece first."""
    with open(path, "rb") as f:
        head = f.read(84)
        n = int(np.frombuffer(head[80:84], "<u4")[0])
        if os.path.getsize(path) != 84 + n * 50:
            return None
        rec = np.fromfile(f, dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")], count=n)
    # Identical corners get identical 64-bit hashes; sorting integers is far faster than sorting raw bytes.
    w = np.ascontiguousarray(rec["v"].reshape(-1, 3)).view("<u4").astype(np.uint64)
    key = (w[:, 0] * np.uint64(0x9E3779B97F4A7C15)) ^ (w[:, 1] * np.uint64(0xC2B2AE3D27D4EB4F)) ^ (w[:, 2] * np.uint64(0x165667B19E3779F9))
    del w, rec
    _, inv = np.unique(key, return_inverse=True)
    t = inv.reshape(-1, 3).astype(np.int64)
    p = np.arange(int(t.max()) + 1, dtype=np.int64)
    a, b = np.concatenate([t[:, 0], t[:, 1]]), np.concatenate([t[:, 1], t[:, 2]])
    while True:
        pa, pb = p[a], p[b]
        lo, hi = np.minimum(pa, pb), np.maximum(pa, pb)
        m = lo != hi
        if not m.any():
            break
        np.minimum.at(p, hi[m], lo[m])
        while True:
            q = p[p]
            if np.array_equal(q, p):
                break
            p = q
    roots, lab, cnt = np.unique(p[t[:, 0]], return_inverse=True, return_counts=True)
    order = np.argsort(-cnt)
    rankv = np.empty_like(order)
    rankv[order] = np.arange(len(order))
    return np.minimum(rankv[lab], 65535).astype("<u2"), len(roots)


def safe_name(s, fallback="print-job"):
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", s or "").strip(" .")
    stem, ext = os.path.splitext(s)
    if len(ext) > 8:   # a dot inside a title, not a file type
        stem, ext = s, ""
    return stem[:90 - len(ext)].rstrip(" .") + ext or fallback


def check_dest(dest):
    """Exports must never land in the model library: the next update would catalog them as new models."""
    if dest:
        p, lib = Path(dest).resolve(), LIB.resolve()
        if p == lib or lib in p.parents:
            raise ValueError("Choose a folder outside your model library")


def run_export(job, name, ids, dest_root, fix=False):
    db = connect()
    try:
        root = Path(dest_root or EXPORTS) / safe_name(name)
        n = 2
        base = root
        while root.exists():
            root = base.with_name(f"{base.name} ({n})")
            n += 1
        root.mkdir(parents=True)
        job["folder"] = str(root)
        marks = ",".join("?" * len(ids))
        files = db.execute(f"""select f.*,k.source,k.title kt,s.factor from files f join kits k on k.id=f.kit_id
                               left join scale_fixes s on s.sha1=f.sha1 where f.id in ({marks}) order by k.source""", ids).fetchall()
        job["total"] = len(files)
        lines, seen = [], {}
        for f in files:
            sub = root / safe_name(f["kt"], "kit")
            sub.mkdir(exist_ok=True)
            stem, ext = os.path.splitext(safe_name(f["name"], "model"))
            if f["user_edited"] and f["title"]:  # a model the user renamed exports under that name
                stem = safe_name(f["title"], stem)
            target, i = sub / (stem + ext), 2
            while target.exists():
                if seen.get(str(target)) == f["sha1"] and f["sha1"]:
                    break
                target = sub / f"{stem} ({i}){ext}"
                i += 1
            if not target.exists():
                try:
                    extract_chain(f["source"], json.loads(f["chain"]), target)
                    seen[str(target)] = f["sha1"]
                    note = ""
                    if fix and f["factor"]:
                        if f["ext"] == ".stl" and scale_stl(target, f["factor"]):
                            note = f"\tscaled x{f['factor']:g}"
                            job["scaled"] += 1
                        else:
                            note = f"\tNOT scaled, set x{f['factor']:g} in your slicer"
                            job["errors"].append(f"{f['name']}: set x{f['factor']:g} in your slicer")
                    lines.append(f"{target.relative_to(root)}\t<- {f['source']}{note}")
                except Exception as ex:
                    job["errors"].append(f"{f['name']}: {ex}")
            job["done"] += 1
        (root / "print_job.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        job["state"] = "done"
    except Exception as ex:
        job["errors"].append(str(ex))
        job["state"] = "failed"
    finally:
        db.close()


def run_kitbash(job, name, parts, dest_root):
    """Bake every placed part into its own STL, plus one assembled STL of the whole model."""
    db = connect()
    try:
        root = Path(dest_root or EXPORTS) / safe_name(name, "kitbash")
        n, base = 2, root
        while root.exists():
            root = base.with_name(f"{base.name} ({n})")
            n += 1
        (root / "parts").mkdir(parents=True)
        job["folder"] = str(root)
        job["total"] = len(parts)
        baked, lines = [], []
        for i, p in enumerate(parts, 1):
            f = db.execute("select f.name,k.title kt from files f join kits k on k.id=f.kit_id where f.id=?", (int(p["id"]),)).fetchone()
            path, fmt = mesh_file(db, int(p["id"]))
            t = collection.bake(collection.read_mesh(path, fmt), p["matrix"])
            stem = safe_name(f"{i:02d} {p.get('slot', 'part')} {os.path.splitext(f['name'])[0]}", "part")
            collection.write_tris(t, root / "parts" / f"{stem}.stl")
            baked.append(t)
            lines.append(f"{stem}.stl\t<- {f['kt']}: {f['name']}")
            job["done"] += 1
        collection.write_tris(np.concatenate(baked), root / "assembled.stl")
        (root / "kitbash.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        job["state"] = "done"
    except Exception as ex:
        job["errors"].append(f"{type(ex).__name__}: {ex}")
        job["state"] = "failed"
    finally:
        db.close()


def edit(db, b):
    allowed = {"kit": ("title", "faction", "category", "scale", "description", "tags"),
               "file": ("title", "part", "support", "tags")}[b["type"]]
    fields = {k: (v or None) for k, v in b["fields"].items() if k in allowed}
    if not fields:
        return
    table = "kits" if b["type"] == "kit" else "files"
    sets = ",".join(f"{k}=?" for k in fields)
    db.execute(f"update {table} set {sets},user_edited=1 where id=?", list(fields.values()) + [int(b["id"])])
    key = collection.file_key(db, b["id"]) if b["type"] == "file" else "kit:" + db.execute("select source from kits where id=?", (b["id"],)).fetchone()[0]
    old = db.execute("select fields from user_edits where key=?", (key,)).fetchone()
    db.execute("insert or replace into user_edits values(?,?)", (key, json.dumps({**(json.loads(old[0]) if old else {}), **fields})))
    if b["type"] == "kit":
        k = db.execute("select * from kits where id=?", (b["id"],)).fetchone()
        ks = " ".join(str(k[c] or "") for c in ("title", "faction", "category", "scale", "description", "tags", "source", "unit", "utype", "era", "armour")).lower()
        db.execute("update kits set search=? where id=?", (ks, k["id"]))
        where, arg = "f.kit_id=?", k["id"]
    else:
        where, arg = "f.id=?", int(b["id"])
    rs = db.execute(f"""select f.id,f.name,f.title,f.dir,f.part,f.support,f.tags,k.search ks from files f
                        join kits k on k.id=f.kit_id where {where}""", (arg,)).fetchall()
    db.executemany("update files set search=? where id=?", [((" ".join(str(r[c] or "") for c in (
        "name", "title", "dir", "part", "support", "tags")) + " " + r["ks"]).lower(), r["id"]) for r in rs])
    db.commit()


class Server(ThreadingHTTPServer):
    allow_reuse_address = False  # on Windows reuse would silently share a port with another program
    daemon_threads = True


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def send_json(self, o, code=200):
        b = json.dumps(o).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def send_path(self, p, ctype=None, cache=True, extra=None):
        if not p or not Path(p).is_file():
            return self.send_error(404)
        size = os.path.getsize(p)
        self.send_response(200)
        self.send_header("Content-Type", ctype or mimetypes.guess_type(str(p))[0] or "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "max-age=31536000, immutable" if cache else "no-cache")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        with open(p, "rb") as f:
            shutil.copyfileobj(f, self.wfile, 1 << 20)

    def do_GET(self):
        # Another website must not reach this server through a name that points at this computer
        if self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
            return self.send_error(403)
        u = urllib.parse.urlparse(self.path)
        p = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
        path = urllib.parse.unquote(u.path)
        db = None
        try:
            m = re.fullmatch(r"/thumb/([0-9a-f]{40})\.webp", path)
            if m:
                return self.send_path(thumb_paths(m[1])[0], "image/webp")
            m = re.fullmatch(r"/sheet/([0-9a-f]{40})\.webp", path)
            if m:
                return self.send_path(thumb_paths(m[1])[1], "image/webp")
            m = re.fullmatch(r"/kitimg/(\d+_\d+\.webp)", path)
            if m:
                return self.send_path(KITIMG / m[1], "image/webp")
            db = connect()
            if path == "/api/facets":
                return self.send_json(facets(db))
            if path == "/api/models":
                return self.send_json(list_models(db, p))
            if path == "/api/kits":
                return self.send_json(list_kits(db, p))
            m = re.fullmatch(r"/api/kit/(\d+)", path)
            if m:
                d = kit_detail(db, int(m[1]))
                return self.send_json(d) if d else self.send_error(404)
            m = re.fullmatch(r"/api/assembly/(\d+)", path)
            if m:
                r = db.execute("select v from settings where k=(select 'assembly:'||source from kits where id=?)", (int(m[1]),)).fetchone()
                return self.send_json(json.loads(r["v"]) if r else None)
            m = re.fullmatch(r"/api/model/(\d+)", path)
            if m:
                d = model_detail(db, int(m[1]))
                return self.send_json(d) if d else self.send_error(404)
            if path == "/api/ids":
                w, a = model_where(p)
                return self.send_json([r[0] for r in db.execute(f"select f.id from {MODEL_FROM} where {w}", a)])
            if path == "/api/summary":
                ids = [int(x) for x in p.get("ids", "").split(",") if x]
                if not ids:
                    return self.send_json([])
                return self.send_json(rows(db.execute(
                    f"select {MODEL_COLS} from {MODEL_FROM} where f.id in ({','.join('?' * len(ids))})", ids)))
            m = re.fullmatch(r"/photo/([0-9a-f]{32}\.jpg)", path)
            if m:
                return self.send_path(hobby.PHOTOS / m[1], "image/jpeg")
            if path == "/api/log":
                return self.send_json(hobby.get_log(db, p))
            if path == "/api/photos":
                return self.send_json(hobby.gallery(db))
            if path == "/api/recipes":
                return self.send_json(hobby.recipes(db))
            if path == "/api/rosters":
                return self.send_json({"rosters": hobby.rosters(db), "roles": hobby.ROLES})
            if path == "/api/wishes":
                return self.send_json(hobby.wishlist(db))
            if path == "/api/random":
                return self.send_json(hobby.random_part(db, MODEL_COLS, MODEL_FROM, p))
            if path == "/api/suggest":
                return self.send_json(hobby.suggest(db, MODEL_COLS, MODEL_FROM, p))
            if path == "/api/squad/pool":
                return self.send_json(hobby.squad_pool(db, MODEL_COLS, MODEL_FROM, p.get("kits", "").split(",")))
            m = re.fullmatch(r"/api/sockets/(\d+)", path)
            if m:
                f, fmt = mesh_file(db, int(m[1]))
                sha = db.execute("select sha1 from files where id=?", (int(m[1]),)).fetchone()[0]
                return self.send_json(hobby.sockets(sha, f, fmt))
            if path == "/api/army":
                return self.send_json(army(db))
            if path == "/api/lists":
                return self.send_json(collection.lists(db))
            m = re.fullmatch(r"/api/list/(\d+)", path)
            if m:
                d = collection.get_list(db, m[1])
                return self.send_json(d) if d else self.send_error(404)
            m = re.fullmatch(r"/listthumb/(\d+)\.png", path)
            if m:
                return self.send_path(collection.LIST_THUMBS / f"{m[1]}.png", "image/png", cache=False)
            m = re.fullmatch(r"/api/similar/(\d+)", path)
            if m:
                return self.send_json(collection.similar(db, m[1], MODEL_COLS, MODEL_FROM, min(int(p.get("limit", 24)), 60)))
            m = re.fullmatch(r"/api/export/([0-9a-f]+)", path)
            if m:
                return self.send_json(JOBS.get(m[1], {"state": "unknown"}))
            m = re.fullmatch(r"/mesh/(\d+)", path)
            if m:
                f, fmt = mesh_file(db, int(m[1]))
                lite = int(p.get("lite", 0))
                if lite in (50000, 100000, 200000, 400000) and f and fmt == ".stl":
                    sha = db.execute("select sha1 from files where id=?", (int(m[1]),)).fetchone()[0]
                    if (os.path.getsize(f) - 84) // 50 > lite:
                        f = lite_mesh(f, sha, lite)
                return self.send_path(f, "application/octet-stream", cache=False, extra={"X-Mesh-Format": fmt or ""})
            m = re.fullmatch(r"/pieces/(\d+)", path)
            if m:
                f, fmt = mesh_file(db, int(m[1]))
                sha = db.execute("select sha1 from files where id=?", (int(m[1]),)).fetchone()[0]
                MESHCACHE.mkdir(parents=True, exist_ok=True)
                cached = MESHCACHE / f"{sha}.pieces"
                if cached.exists():
                    raw = cached.read_bytes()
                    res = (raw[4:], int.from_bytes(raw[:4], "little"))
                else:
                    r = piece_labels(f) if fmt == ".stl" else None
                    if r is None:
                        return self.send_error(404)
                    res = (r[0].tobytes(), r[1])
                    cached.write_bytes(res[1].to_bytes(4, "little") + res[0])
                b = res[0]
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(b)))
                self.send_header("X-Pieces", str(res[1]))
                self.end_headers()
                self.wfile.write(b)
                return
            rel = "index.html" if path == "/" else path.lstrip("/")
            t = (STATIC / rel).resolve()
            if STATIC.resolve() not in t.parents:
                return self.send_error(403)
            ctype = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}.get(t.suffix)
            return self.send_path(t, ctype, cache=False)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass
        except Exception as ex:
            try:
                self.send_json({"error": f"{type(ex).__name__}: {ex}"}, 500)
            except Exception:
                pass
        finally:
            if db:
                db.close()

    def do_POST(self):
        # Only this app's own page may write: blocks other websites from poking the local server.
        if self.headers.get("Content-Type") != "application/json" or \
                self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
            return self.send_error(403)
        if int(self.headers.get("Content-Length", 0)) > 40_000_000:
            return self.send_error(413)
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or "{}")
        db = connect()
        try:
            check_dest(body.get("dest"))
            if self.path == "/api/export":
                jid = uuid.uuid4().hex
                JOBS[jid] = job = {"state": "running", "done": 0, "total": len(body["ids"]), "errors": [], "folder": None, "scaled": 0}
                threading.Thread(target=run_export, args=(job, body.get("name"), [int(i) for i in body["ids"]],
                                                          body.get("dest"), bool(body.get("fix"))), daemon=True).start()
                return self.send_json({"job": jid})
            simple = {"/api/log": lambda: {"added": hobby.add_log(db, body)},
                      "/api/log/delete": lambda: db.execute("delete from printlog where id=?", (int(body["id"]),)) and db.commit() or {"ok": True},
                      "/api/log/fixed": lambda: db.execute("update printlog set fixed=1 where id=?", (int(body["id"]),)) and db.commit() or {"ok": True},
                      "/api/photo": lambda: {"file": hobby.add_photo(db, body)},
                      "/api/photo/delete": lambda: hobby.del_photo(db, body["file"]) or {"ok": True},
                      "/api/recipe": lambda: {"id": hobby.save_recipe(db, body)},
                      "/api/recipe/delete": lambda: hobby.del_recipe(db, body["id"]) or {"ok": True},
                      "/api/recipe/link": lambda: hobby.link_recipe(db, body["id"], body.get("recipe")) or {"ok": True},
                      "/api/roster": lambda: {"id": hobby.save_roster(db, body)},
                      "/api/roster/delete": lambda: db.execute("delete from rosters where id=?", (int(body["id"]),)) and db.commit() or {"ok": True},
                      "/api/wish": lambda: {"id": hobby.add_wish(db, body)},
                      "/api/wish/delete": lambda: db.execute("delete from wishes where id=?", (int(body["id"]),)) and db.commit() or {"ok": True},
                      "/api/wish/seen": lambda: hobby.wish_seen(db) or {"ok": True}}
            if self.path in simple:
                return self.send_json(simple[self.path]())
            if self.path in ("/api/squad/export", "/api/blender"):
                jid = uuid.uuid4().hex
                JOBS[jid] = job = {"state": "running", "done": 0, "total": 0, "errors": [], "folder": None}
                if self.path == "/api/blender":
                    args = (job, body.get("name") or "3Dino", body["parts"], mesh_file)
                    threading.Thread(target=hobby.run_blender_send, args=args, daemon=True).start()
                else:
                    args = (job, body.get("name"), body["members"], body.get("dest"), safe_name, EXPORTS, bool(body.get("fix")))
                    threading.Thread(target=hobby.run_squad_export, args=args, daemon=True).start()
                return self.send_json({"job": jid})
            if self.path == "/api/userscale":
                for item in body.get("items") or [body]:  # several parts of a kit change together
                    r = db.execute("select f.sha1,max(m.dx,m.dy,m.dz) s from files f join meshes m on m.sha1=f.sha1 where f.id=?", (int(item["id"]),)).fetchone()
                    if not r:
                        continue
                    factor = float(item["factor"])
                    db.execute("insert or replace into user_scale values(?,?)", (r["sha1"], factor))
                    if abs(factor - 1) < 1e-3:   # the file's own size, and the choice beats later estimates
                        db.execute("delete from scale_fixes where sha1=?", (r["sha1"],))
                        continue
                    db.execute("insert or replace into scale_fixes values(?,?,?,?,?)", (r["sha1"], factor, "your own choice of size", round(r["s"], 1), round(r["s"] * factor, 1)))
                db.commit()
                return self.send_json({"ok": True})
            if self.path == "/api/assembly":
                source = db.execute("select source from kits where id=?", (int(body["kit"]),)).fetchone()["source"]
                db.execute("insert or replace into settings values(?,?)", ("assembly:" + source, json.dumps(body["state"])))
                db.commit()
                return self.send_json({"ok": True})
            if self.path == "/api/mark":
                return self.send_json(collection.set_mark(db, body))
            if self.path == "/api/list":
                return self.send_json({"id": collection.save_list(db, body)})
            if self.path == "/api/list/rename":
                db.execute("update lists set name=?,updated=? where id=?", ((body.get("name") or "Untitled").strip()[:90], time.time(), int(body["id"])))
                db.commit()
                return self.send_json({"ok": True})
            if self.path == "/api/list/delete":
                collection.delete_list(db, body["id"])
                return self.send_json({"ok": True})
            if self.path == "/api/kitbash/export":
                jid = uuid.uuid4().hex
                JOBS[jid] = job = {"state": "running", "done": 0, "total": len(body["parts"]), "errors": [], "folder": None}
                threading.Thread(target=run_kitbash, args=(job, body.get("name"), body["parts"], body.get("dest")), daemon=True).start()
                return self.send_json({"job": jid})
            if self.path in ("/api/flag", "/api/unflag"):
                r = db.execute(f"""select {FLAG_KEY} key,f.name,k.title kt,f.part from files f join kits k on k.id=f.kit_id
                                   where f.id=?""", (int(body["id"]),)).fetchone()
                if self.path == "/api/flag":
                    db.execute("""insert or replace into flags(key,name,kit,part,note,suggested,status,created)
                                  values(?,?,?,?,?,?,'open',?)""", (r["key"], r["name"], r["kt"], r["part"],
                                                                     body.get("note") or None, body.get("suggested") or None, time.time()))
                else:
                    db.execute("delete from flags where key=? and status='open'", (r["key"],))
                db.commit()
                return self.send_json({"ok": True})
            if self.path == "/api/edit":
                edit(db, body)
                return self.send_json({"ok": True})
            if self.path == "/api/reveal":
                folder = body.get("folder")
                if folder and Path(folder).is_dir():
                    os.startfile(folder)
                return self.send_json({"ok": True})
            self.send_error(404)
        except Exception as ex:
            self.send_json({"error": f"{type(ex).__name__}: {ex}"}, 500)
        finally:
            db.close()


def main():
    try:
        srv = Server(("127.0.0.1", PORT), H)
    except OSError:
        print(f"Port {PORT} is already in use. If 3Dino is already open, use that window.")
        webbrowser.open(f"http://127.0.0.1:{PORT}/")
        return
    url = f"http://127.0.0.1:{PORT}/"
    print("3Dino running at", url, "- close this window to stop it")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.6, webbrowser.open, (url,)).start()
    srv.serve_forever()


if __name__ == "__main__":
    main()
