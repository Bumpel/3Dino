"""The hobby side: print log, photos, paint recipes, army roster, wishlist, kit checks, part suggestions, connection
faces for snapping, squad export, and sending models to the user's Blender. All records use the content key of a
file, so they survive catalog updates."""
import base64, json, re, sys, time, uuid
from collections import Counter
from pathlib import Path
from mmcore import *
import collection

PHOTOS = DATA / "photos"
ROLES = ["HQ", "Troops", "Elites", "Fast Attack", "Heavy Support", "Transport", "Flyer", "Other"]
SIDE = re.compile(r"(?<![a-z0-9])(l|r|left|right)(?![a-z])")
# Left and right in a filename: the full word, or a lone L or R at the very end (a mid-name "R" is often a squad code)
KIT_SIDE = re.compile(r"(?<![a-z0-9])(left|right)(?![a-z])|(?<![a-z0-9])(l|r)$")
_sockets = {}


def rows(cur):
    return [dict(r) for r in cur.fetchall()]


# ---- print log
def add_log(db, b):
    n = 0
    for fid in b["ids"]:
        f = db.execute("select f.name,k.title kt from files f join kits k on k.id=f.kit_id where f.id=?", (int(fid),)).fetchone()
        key = collection.file_key(db, fid)
        db.execute("""insert into printlog(key,name,kit,date,result,resin,settings,note,fixed) values(?,?,?,?,?,?,?,?,0)""",
                   (key, f["name"], f["kt"], b.get("date") or time.strftime("%Y-%m-%d"), b.get("result", "ok"),
                    (b.get("resin") or "").strip() or None, (b.get("settings") or "").strip() or None, (b.get("note") or "").strip() or None))
        if b.get("result", "ok") == "ok":
            cur = db.execute("select printed from marks where key=?", (key,)).fetchone()
            if not cur or not cur["printed"]:
                collection.set_mark(db, {"id": fid, "printed": True})
            db.execute("update printlog set fixed=1 where key=? and result='failed'", (key,))
        n += 1
    db.commit()
    return n


def get_log(db, p):
    w = "where result='failed' and fixed=0" if p.get("open") else ""
    out = rows(db.execute(f"select * from printlog {w} order by date desc,id desc limit 500"))
    for r in out:
        r["model_id"] = collection.key_to_id(db, r["key"])
    return out


def model_log(db, fid):
    key = collection.file_key(db, fid)
    return rows(db.execute("select * from printlog where key=? order by date desc,id desc limit 30", (key,)))


# ---- photos
def add_photo(db, b):
    head, data = b["data"].split(",", 1)
    if not head.startswith("data:image/jpeg"):
        raise ValueError("expected a JPEG")
    PHOTOS.mkdir(exist_ok=True)
    name = uuid.uuid4().hex + ".jpg"
    (PHOTOS / name).write_bytes(base64.b64decode(data))
    db.execute("insert into photos(key,file,added) values(?,?,?)", (collection.file_key(db, b["id"]), name, time.time()))
    db.commit()
    return name


def del_photo(db, name):
    if re.fullmatch(r"[0-9a-f]{32}\.jpg", name):
        db.execute("delete from photos where file=?", (name,))
        db.commit()
        (PHOTOS / name).unlink(missing_ok=True)


def gallery(db):
    out = rows(db.execute("select file,key from photos order by id desc limit 300"))
    for r in out:
        r["model_id"] = collection.key_to_id(db, r["key"])
    return out


# ---- paint recipes
def save_recipe(db, b):
    v = ((b.get("name") or "Untitled").strip()[:90], (b.get("faction") or "").strip() or None, (b.get("paints") or "").strip(), (b.get("steps") or "").strip())
    if b.get("id"):
        db.execute("update recipes set name=?,faction=?,paints=?,steps=? where id=?", v + (int(b["id"]),))
        rid = int(b["id"])
    else:
        rid = db.execute("insert into recipes(name,faction,paints,steps) values(?,?,?,?)", v).lastrowid
    db.commit()
    return rid


def del_recipe(db, rid):
    db.execute("delete from recipes where id=?", (int(rid),))
    db.execute("delete from recipe_links where recipe_id=?", (int(rid),))
    db.commit()


def link_recipe(db, fid, rid):
    key = collection.file_key(db, fid)
    db.execute("delete from recipe_links where key=?", (key,))
    if rid:
        db.execute("insert into recipe_links(key,recipe_id) values(?,?)", (key, int(rid)))
    db.commit()


def recipes(db):
    out = rows(db.execute("""select r.*,(select count(*) from recipe_links l where l.recipe_id=r.id) models from recipes r order by name"""))
    return out


def model_recipes(db, fid, faction):
    key = collection.file_key(db, fid)
    linked = db.execute("select recipe_id from recipe_links where key=?", (key,)).fetchone()
    return {"linked": linked[0] if linked else None,
            "faction": rows(db.execute("select id,name from recipes where faction=? order by name", (faction,))) if faction else []}


# ---- roster
def _unit_status(db, name):
    terms = [t for t in re.split(r"\s+", name.lower().strip()) if t]
    if not terms:
        return {"kits": 0, "have": 0, "painted": 0}
    w = " and ".join("k.search like ?" for _ in terms)
    a = [f"%{t}%" for t in terms]
    kits = db.execute(f"select count(*) from kits k where k.dup_of is null and k.state='done' and {w}", a).fetchone()[0]
    r = db.execute(f"""select coalesce(sum(c.qty),0),coalesce(sum(case when c.painted=1 then c.qty else 0 end),0)
        from marks c join files f on c.key=coalesce(f.sha1,(select source from kits x where x.id=f.kit_id)||'|'||f.chain)
        join kits k on k.id=f.kit_id where f.dup_of is null and f.part in ('Full model','Torso') and {w}""", a).fetchone()
    return {"kits": kits, "have": r[0], "painted": r[1]}


def rosters(db):
    out = []
    for r in db.execute("select * from rosters order by name").fetchall():
        units = json.loads(r["units"])
        for u in units:
            u.update(_unit_status(db, u.get("name", "")))
        out.append({"id": r["id"], "name": r["name"], "faction": r["faction"], "units": units})
    return out


def save_roster(db, b):
    units = [{"role": u.get("role") if u.get("role") in ROLES else "Other", "name": (u.get("name") or "").strip()[:90],
              "want": max(0, int(u.get("want") or 0))} for u in b.get("units", []) if (u.get("name") or "").strip()]
    name, fac = (b.get("name") or "My army").strip()[:90], (b.get("faction") or "").strip() or None
    if b.get("id"):
        db.execute("update rosters set name=?,faction=?,units=? where id=?", (name, fac, json.dumps(units), int(b["id"])))
        rid = int(b["id"])
    else:
        rid = db.execute("insert into rosters(name,faction,units) values(?,?,?)", (name, fac, json.dumps(units))).lastrowid
    db.commit()
    return rid


# ---- wishlist
def _setting(db, k, default=None):
    r = db.execute("select v from settings where k=?", (k,)).fetchone()
    return r[0] if r else default


def wishlist(db):
    seen = int(_setting(db, "wish_seen", 0) or 0)
    out = []
    for r in db.execute("select * from wishes order by id desc").fetchall():
        terms = [t for t in re.split(r"\s+", r["name"].lower().strip()) if t]
        w = " and ".join("k.search like ?" for _ in terms) or "0"
        a = [f"%{t}%" for t in terms]
        m = rows(db.execute(f"""select k.id,k.title,k.cover from kits k where k.dup_of is null and k.state='done'
            and exists(select 1 from files f where f.kit_id=k.id) and {w} order by k.id desc limit 12""", a))
        out.append({"id": r["id"], "name": r["name"], "note": r["note"], "kits": m, "new": sum(1 for x in m if x["id"] > max(seen, r["from_kit"] or 0))})
    return out


def add_wish(db, b):
    top = db.execute("select max(id) from kits").fetchone()[0] or 0
    rid = db.execute("insert into wishes(name,note,from_kit) values(?,?,?)", ((b.get("name") or "").strip()[:90], (b.get("note") or "").strip() or None, top)).lastrowid
    db.commit()
    return rid


def wish_seen(db):
    top = db.execute("select max(id) from kits").fetchone()[0] or 0
    db.execute("insert or replace into settings(k,v) values('wish_seen',?)", (str(top),))
    db.commit()


# ---- kit completeness
def kit_check(db, kid):
    files = rows(db.execute("select name,part from files where kit_id=? and kind='mesh'", (kid,)))
    if len(files) < 5:
        return []
    k = db.execute("select utype,category from kits where id=?", (kid,)).fetchone()
    parts = Counter(f["part"] for f in files)
    notes = []
    if k["utype"] != "Bits" and k["category"] not in ("Weapons & wargear bits", "Heads & helmets", "Shoulder pads", "Bases & terrain"):
        whole = parts["Full model"] + parts["Torso"]
        if parts["Head"] and not whole:
            notes.append(f"{parts['Head']} heads but no body in this kit")
        if parts["Arm"] and not whole:
            notes.append(f"{parts['Arm']} arms but no body in this kit")
    groups = {}
    for f in files:
        if f["part"] not in ("Arm", "Hand", "Legs", "Shoulder pad", "Wings"):
            continue
        low = re.sub(r"\.[a-z0-9]+$", "", f["name"].lower()).replace("_", " ").replace("-", " ")
        m = KIT_SIDE.search(low.strip())
        if m:
            side = "L" if (m[1] or m[2])[0] == "l" else "R"
            groups.setdefault(KIT_SIDE.sub("#", low.strip(), count=1), {})[side] = f["name"]
    pairs = sum(1 for g in groups.values() if len(g) == 2)
    if pairs >= 2:  # only trust left and right naming if the kit really uses it
        for g in groups.values():
            if len(g) == 1:
                side, name = next(iter(g.items()))
                notes.append(f"{name} has no {'right' if side == 'L' else 'left'} version")
    return notes[:10]


# ---- builder help
def random_part(db, cols, frm, p):
    w = ["f.dup_of is null", "f.kind='mesh'", "m.error is null", "m.tris<2500000", "(f.tags is null or f.tags not like '%do not print%')",
         "(f.support is null or f.support!='presupported')"]
    a = []
    for col, key in (("f.part", "part"), ("k.faction", "faction")):
        if p.get(key):
            w.append(f"{col}=?")
            a.append(p[key])
    w.append("k.scale='28-32 mm tabletop'")
    r = db.execute(f"select {cols} from {frm} where {' and '.join(w)} order by random() limit 1", a).fetchone()
    return dict(r) if r else None


def suggest(db, cols, frm, p):
    """Parts that are likely to fit: same kit as the body, the partner of the other arm, then similar shapes."""
    part, out, seen = p.get("part"), [], set()

    def add(items, why):
        for r in items:
            d = dict(r)
            if d["sha1"] not in seen and d.get("part") == part and d.get("error") is None:
                seen.add(d["sha1"])
                d["why"] = why
                out.append(d)

    good = "f.dup_of is null and f.kind='mesh' and m.error is null and (f.support is null or f.support!='presupported') and (f.tags is null or f.tags not like '%do not print%')"
    other = db.execute("select name,kit_id,sha1 from files where id=?", (int(p["other"]),)).fetchone() if p.get("other") else None
    if other:
        low = other["name"].lower()
        twin = SIDE.sub(lambda m: {"l": "r", "r": "l", "left": "right", "right": "left"}[m[1]], low, count=1)
        if twin != low:
            add(db.execute(f"select {cols} from {frm} where f.kit_id=? and lower(f.name)=? and {good}", (other["kit_id"], twin)).fetchall(), "Matching pair")
    for key, why in (("body", "Same kit as the body"), ("legs", "Same kit as the legs")):
        if p.get(key):
            kid = db.execute("select kit_id from files where id=?", (int(p[key]),)).fetchone()
            if kid:
                add(db.execute(f"select {cols} from {frm} where f.kit_id=? and f.part=? and {good} limit 30", (kid[0], part)).fetchall(), why)
    if other:
        add(collection.similar(db, p["other"], cols, frm, 24), "Similar pose")
    return out[:36]


def sockets(sha, path, fmt):
    """Flat faces big enough to be connection surfaces: centre, outward normal and radius, in the file's coordinates."""
    if sha in _sockets:
        return _sockets[sha]
    t = collection.read_mesh(path, fmt).astype(np.float64)
    c = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    area = np.linalg.norm(c, axis=1) / 2
    ok = area > 1e-9
    t, c, area = t[ok], c[ok], area[ok]
    n = c / (2 * area[:, None])
    mid = t.mean(1)
    span = float(np.linalg.norm(t.reshape(-1, 3).max(0) - t.reshape(-1, 3).min(0))) or 1
    q = np.round(n * 12).astype(np.int64)
    d = np.round((n * mid).sum(1) / (span * 0.004)).astype(np.int64)
    key = ((q[:, 0] + 16) * 33 + q[:, 1] + 16) * 33 + q[:, 2] + 16
    key = key * 100003 + d
    u, inv = np.unique(key, return_inverse=True)
    sums = np.bincount(inv, area)
    out = []
    for i in np.argsort(-sums)[:10]:
        if sums[i] < area.sum() * 0.004:
            break
        m = inv == i
        w = area[m] / sums[i]
        ctr = (mid[m] * w[:, None]).sum(0)
        nor = (n[m] * w[:, None]).sum(0)
        nor /= np.linalg.norm(nor) + 1e-12
        out.append({"c": ctr.round(4).tolist(), "n": nor.round(4).tolist(), "r": round(float((sums[i] / np.pi) ** 0.5), 3)})
    _sockets[sha] = out
    return out


# ---- squads
def squad_pool(db, cols, frm, kits, heavy=False):
    ids = [int(k) for k in kits]
    marks = ",".join("?" * len(ids))
    good = "f.dup_of is null and f.kind='mesh' and m.error is null and (f.support is null or f.support!='presupported') and (f.tags is null or f.tags not like '%do not print%')"
    items = rows(db.execute(f"select {cols} from {frm} where f.kit_id in ({marks}) and f.part in ('Legs','Torso','Head','Arm','Backpack','Shoulder pad','Weapon','Full model','Base') and {good}", ids))
    return items


def run_squad_export(job, name, members, dest, safe_name, exports, fix=False):
    db = connect()
    try:
        root = Path(dest or exports) / safe_name(name, "squad")
        n, base = 2, root
        while root.exists():
            root = base.with_name(f"{base.name} ({n})")
            n += 1
        root.mkdir(parents=True)
        job["folder"] = str(root)
        job["total"] = sum(len(m["ids"]) for m in members)
        lines = []
        for m in members:
            sub = root / safe_name(m["label"], "member")
            sub.mkdir()
            for fid in m["ids"]:
                f = db.execute("""select f.*,k.source,s.factor from files f join kits k on k.id=f.kit_id
                                   left join scale_fixes s on s.sha1=f.sha1 where f.id=?""", (int(fid),)).fetchone()
                if not f:   # gone from the catalog since the plan was made
                    job["done"] += 1
                    job["errors"].append("A file is no longer in the library")
                    continue
                count = int((m.get("counts") or {}).get(str(fid), 1))
                stem, ext = os.path.splitext(safe_name(f["name"], "part"))
                if count > 1:   # a plate may need several copies of one file
                    stem += f" x{count}"
                t, i = sub / (stem + ext), 2
                while t.exists():
                    t = sub / f"{stem} ({i}){ext}"
                    i += 1
                job["done"] += 1
                try:
                    extract_chain(f["source"], json.loads(f["chain"]), t)
                except Exception as ex:   # one bad file must not cost the whole export
                    t.unlink(missing_ok=True)
                    job["errors"].append(f"{f['name']} could not be copied ({type(ex).__name__})")
                    lines.append(f"{m['label']}\t{f['name']}\tFAILED")
                    continue
                note = ""
                if fix and f["factor"]:
                    if f["ext"] == ".stl" and scale_stl(t, f["factor"]):
                        note = f"\tscaled x{f['factor']:g}"
                    else:
                        note = f"\tNOT scaled, set x{f['factor']:g} in your slicer"
                        job["errors"].append(f"{f['name']}: set x{f['factor']:g} in your slicer")
                lines.append(f"{m['label']}\t{count}x\t{f['name']}\t<- {f['source']}{note}")
        (root / "squad.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
        job["state"] = "done"
    except Exception as ex:
        job["errors"].append(f"{type(ex).__name__}: {ex}")
        job["state"] = "failed"
    finally:
        db.close()


# ---- Blender
def run_blender_send(job, name, parts, mesh_file):
    """Import models into the user's open Blender, in their own collection. The viewport and the file are not touched."""
    sys.path.insert(0, str(ROOT.parent))
    try:
        from claude_tools.bridge import Blender
    except ImportError:   # an optional helper that talks to a running Blender, not part of this project
        job["errors"].append("Send to Blender needs the claude_tools bridge beside this folder")
        job["state"] = "failed"
        return
    db = connect()
    try:
        items = []
        for p in parts:
            f = db.execute("select name from files where id=?", (int(p["id"]),)).fetchone()
            path, fmt = mesh_file(db, int(p["id"]))
            items.append({"path": str(path), "fmt": fmt, "name": os.path.splitext(f["name"])[0], "matrix": p.get("matrix")})
        job["total"] = len(items)
        code = f"""
import bpy, json
from mathutils import Matrix
items = json.loads({json.dumps(json.dumps(items))})
base = {json.dumps(name)}
col = bpy.data.collections.new(base)
bpy.context.scene.collection.children.link(col)
for it in items:
    before = set(bpy.data.objects)
    if it['fmt'] == '.obj':
        bpy.ops.wm.obj_import(filepath=it['path'])
    else:
        bpy.ops.wm.stl_import(filepath=it['path'])
    for o in [x for x in bpy.data.objects if x not in before]:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        col.objects.link(o)
        o.name = it['name']
        if it['matrix']:
            m = it['matrix']
            o.matrix_world = Matrix([[m[0], m[4], m[8], m[12]], [m[1], m[5], m[9], m[13]], [m[2], m[6], m[10], m[14]], [m[3], m[7], m[11], m[15]]])
print('imported', len(col.objects), 'into', col.name)
"""
        job["result"] = Blender(timeout=600).exec(code)
        job["done"] = len(items)
        job["state"] = "done"
    except Exception as ex:
        job["errors"].append(f"{type(ex).__name__}: {str(ex)[:300]}")
        job["state"] = "failed"
    finally:
        db.close()
