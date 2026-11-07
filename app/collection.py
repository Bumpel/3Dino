"""The user's own data: marks (favourite, printed, painted, quantity), saved lists and kitbashes, similar models,
versions of a model, and baking a kitbash into printable STLs. Everything is keyed by file content, not by row id,
so it survives catalog updates."""
import base64, json, re, time
from mmcore import *

KEY = "coalesce(f.sha1,k.source||'|'||f.chain)"
LIST_THUMBS = DATA / "listthumbs"
_index = {"mtime": None, "sha": None, "vec": None, "pos": None}


def file_key(db, fid):
    return db.execute(f"select {KEY} from files f join kits k on k.id=f.kit_id where f.id=?", (int(fid),)).fetchone()[0]


def key_to_id(db, key):
    r = db.execute(f"""select f.id from files f join kits k on k.id=f.kit_id where {KEY}=?
                       order by f.dup_of is not null,f.id limit 1""", (key,)).fetchone()
    return r[0] if r else None


def set_mark(db, b):
    key = file_key(db, b["id"])
    cur = db.execute("select * from marks where key=?", (key,)).fetchone()
    m = dict(cur) if cur else {"key": key, "favourite": 0, "printed": 0, "painted": 0, "qty": 0, "note": None}
    for f in ("favourite", "printed", "painted"):
        if f in b:
            m[f] = 1 if b[f] else 0
    if "note" in b:
        m["note"] = (b["note"] or "").strip()[:500] or None
    if "qty" in b:
        m["qty"] = max(0, min(9999, int(b["qty"] or 0)))
        m["printed"] = 1 if m["qty"] else 0
    if "printed" in b and not b["printed"]:  # taking "printed" off clears what depends on it
        m["qty"] = m["painted"] = 0
    if m["painted"]:
        m["printed"] = 1
    if not m["printed"]:
        m["painted"] = m["qty"] = 0
    elif not m["qty"]:
        m["qty"] = 1
    if any((m["favourite"], m["printed"], m["painted"], m["note"])):
        db.execute("""insert or replace into marks(key,favourite,printed,painted,qty,note,updated) values(?,?,?,?,?,?,?)""",
                   (key, m["favourite"], m["printed"], m["painted"], m["qty"], m["note"], time.time()))
    else:
        db.execute("delete from marks where key=?", (key,))
    db.commit()
    return {k: m[k] for k in ("favourite", "printed", "painted", "qty", "note")}


def lists(db):
    out = []
    for r in db.execute("select id,name,kind,data,updated from lists order by updated desc"):
        d = json.loads(r["data"])
        out.append({"id": r["id"], "name": r["name"], "kind": r["kind"], "count": len(d.get("items", [])), "updated": r["updated"],
                    "thumb": (LIST_THUMBS / f"{r['id']}.png").exists(),
                    "first": next((i["key"] for i in d.get("items", []) if len(i["key"]) == 40), None)})
    return out


def get_list(db, lid):
    r = db.execute("select * from lists where id=?", (int(lid),)).fetchone()
    if not r:
        return None
    d = json.loads(r["data"])
    items, missing = [], 0
    for it in d.get("items", []):
        fid = key_to_id(db, it["key"])
        if fid is None:
            missing += 1
        else:
            items.append({**it, "id": fid})
    return {"id": r["id"], "name": r["name"], "kind": r["kind"], "items": items, "missing": missing, "extra": d.get("extra")}


def save_list(db, b):
    items = []
    for it in b.get("items", []):
        e = {k: v for k, v in it.items() if k not in ("id",)}
        e["key"] = it.get("key") or file_key(db, it["id"])
        items.append(e)
    data = json.dumps({"items": items, "extra": b.get("extra")})
    name = (b.get("name") or "Untitled").strip()[:90] or "Untitled"
    kind = b.get("kind", "selection")
    lid = int(b["list_id"]) if b.get("list_id") else None
    # The list may have been deleted meanwhile, and its number reused for something else
    if not lid or not db.execute("update lists set name=?,data=?,updated=? where id=? and kind=?", (name, data, time.time(), lid, kind)).rowcount:
        lid = db.execute("insert into lists(name,kind,data,updated) values(?,?,?,?)", (name, kind, data, time.time())).lastrowid
    db.commit()
    if b.get("thumb", "").startswith("data:image/png;base64,"):
        LIST_THUMBS.mkdir(exist_ok=True)
        (LIST_THUMBS / f"{lid}.png").write_bytes(base64.b64decode(b["thumb"].split(",", 1)[1]))
    return lid


def delete_list(db, lid):
    db.execute("delete from lists where id=?", (int(lid),))
    db.commit()
    (LIST_THUMBS / f"{int(lid)}.png").unlink(missing_ok=True)


def _load_index():
    p = DATA / "similar.npz"
    if not p.exists():
        return False
    m = p.stat().st_mtime
    if _index["mtime"] != m:
        z = np.load(p)
        _index.update(mtime=m, sha=[str(s) for s in z["sha"]], vec=z["vec"].astype(np.float32))
        _index["pos"] = {s: i for i, s in enumerate(_index["sha"])}
    return True


def similar(db, fid, cols, frm, limit=24):
    r = db.execute("select sha1,part,kit_id from files where id=?", (int(fid),)).fetchone()
    if not r or not _load_index() or r["sha1"] not in _index["pos"]:
        return []
    score = _index["vec"] @ _index["vec"][_index["pos"][r["sha1"]]]
    order = np.argsort(-score)[:limit * 5 + 1]
    out, seen = [], {r["sha1"]}
    for i in order:
        sha = _index["sha"][int(i)]
        if sha in seen:
            continue
        seen.add(sha)
        row = db.execute(f"select {cols} from {frm} where f.sha1=? order by f.dup_of is not null limit 1", (sha,)).fetchone()
        if row:
            d = dict(row)
            d["score"] = round(float(score[int(i)]), 3)
            out.append(d)
        if len(out) >= limit:
            break
    return out


NOISE = re.compile(r"(pre)?[ _-]?(un)?[ _-]?(supported|support|sup|repaired|fixed|fix|hollow(ed)?|lod\d*|printed|user[ _-]?friendly)\b|\(\d+\)|[ _-]v\d+(\.\d+)?$", re.I)


def stem(name):
    s = re.sub(r"\.[A-Za-z0-9]{2,8}$", "", name)
    return re.sub(r"[ _-]+", " ", NOISE.sub("", s)).strip().lower()


def versions(db, fid, cols, frm):
    """Other files of the same kit that are the same model: supported, unsupported, repaired, hollow."""
    r = db.execute("select name,kit_id,sha1 from files where id=?", (int(fid),)).fetchone()
    if not r:
        return []
    me = stem(r["name"])
    if not me:
        return []
    out = []
    for x in db.execute(f"select {cols} from {frm} where f.kit_id=? and f.id!=? and f.dup_of is null", (r["kit_id"], int(fid))):
        if stem(x["name"]) == me and x["sha1"] != r["sha1"]:
            out.append(dict(x))
    return out


def read_mesh(path, fmt):
    """Load a viewer mesh as an (n,3,3) triangle array, in the same coordinates the viewer shows."""
    if fmt == ".obj":
        v, t = [], []
        with open(path, errors="replace") as f:
            for line in f:
                if line.startswith("v "):
                    v.append(line.split()[1:4])
                elif line.startswith("f "):
                    ids = [int(p.split("/")[0]) for p in line.split()[1:]]
                    t += [(ids[0], ids[i], ids[i + 1]) for i in range(1, len(ids) - 1)]
        v = np.array(v, np.float32)
        t = np.array(t, np.int64)
        t = np.where(t < 0, t + len(v), t - 1)
        v = v[:, [0, 2, 1]] * np.array((1, -1, 1), np.float32)  # the viewer stands OBJ files up
        return v[t]
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        head = f.read(84)
    n = int.from_bytes(head[80:84], "little")
    if 84 + n * 50 == size:
        return np.fromfile(path, dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")], count=n, offset=84)["v"]
    vals = re.findall(rb"vertex\s+(\S+)\s+(\S+)\s+(\S+)", open(path, "rb").read())
    return np.array(vals, dtype=np.float32).reshape(-1, 3, 3)


def write_tris(tris, out):
    rec = np.zeros(len(tris), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["v"] = tris
    with open(out, "wb") as f:
        f.write(b"\0" * 80)
        f.write(np.uint32(len(tris)).tobytes())
        rec.tofile(f)


def bake(tris, matrix):
    """Apply a column-major 4x4 matrix from the viewer. Mirrored parts get their winding turned back."""
    m = np.array(matrix, np.float64).reshape(4, 4).T
    t = (tris.reshape(-1, 3).astype(np.float64) @ m[:3, :3].T + m[:3, 3]).astype(np.float32).reshape(-1, 3, 3)
    return t[:, ::-1] if np.linalg.det(m[:3, :3]) < 0 else t
