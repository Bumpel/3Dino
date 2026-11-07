"""Derive everything that does not need Blender: part tags, support state, file-level duplicates, kit titles,
kit grouping and search text. Applies labels.json (kit review). Fast and safe to re-run at any time.
Anything edited by hand in the app (user_edited) is left alone."""
import json, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *

LABELS = ROOT / "labels.json"

# First match wins, so specific parts come before general ones.
PARTS = [
    ("Base", r"\b(base|bases|basing|plinth|scenic|stand|pedestal|display)\b|\bbase[_\d]|[_\d]base\b|\d+mm\b"),
    ("Head", r"head|helm(?!et)?\b|helmet|face|skull|hood|mask|\bcrest"),
    ("Shoulder pad", r"shoulder|pauldron|\bpads?\b|\bspad"),
    ("Backpack", r"back ?pack|jump ?pack|jetpack|\bpack\b|\bbp\d*\b|bakcpack"),
    ("Hand", r"\bhands?\b|_hand|hand_|palm|\bfist|\bclaw"),
    ("Arm", r"\barms?\b|arm[_\d]|[_\d]arm\b|\barm\b|forearm|\bl[ _-]?arm|\br[ _-]?arm|elbow"),
    ("Legs", r"\blegs?\b|legs?[_\d]|[_\d]legs?\b|\bfeet\b|\bfoot\b|\bthigh|\bknee|\bboots?\b|lower ?body"),
    ("Torso", r"torso|chest|\bbody\b|bodies|body[_\d]|[_\d]body\b|upper ?body|\bwaist|\babdomen|\bpelvis"),
    ("Cloth & cape", r"\bcape|cloak|tabard|\brobe|loincloth|skirt"),
    ("Wings", r"\bwings?\b|wing[_\d]|[_\d]wing\b"),
    ("Shield", r"shield|\bbuckler"),
    ("Banner", r"banner|\bflag|standard\b|icon bearer"),
    ("Weapon", r"bolter|bolt ?pistol|\bgun|rifle|pistol|cannon|\bsword|\baxe|hammer|\bmace|\bspear|\blance\b|lance_|"
               r"\bblade|melta|plasma|flamer|lascannon|heavy ?weapon|autocannon|missile|rocket|launcher|glaive|"
               r"chainsword|chain ?fist|\bstaff\b|\bknife|dagger|halberd|weapon|\bscythe|\bsmg\b|shotgun|\bcombi"),
    ("Vehicle part", r"\bhull\b|turret|sponson|\btracks?\b|hatch|\bdoor|\bwheels?\b|\bchassis|\bengine|\bcockpit|"
                     r"\bcupola|\bexhaust|\bramp\b|\bfender"),
    ("Accessory", r"\bbits?\b|pouch|grenade|\bbook|\btome|\bscroll|\bbelt|purity|\bchain|\baccessor|\bcable|"
                  r"\bspike|\bantenna|\bdecor|\bornament|\bvial|\bsatchel|\btrophy"),
]
PARTS = [(n, re.compile(p)) for n, p in PARTS]
# Naming schemes that beat keywords: a Terran_mk file is a helmet even if it says "Spike",
# and ArmR_/ArmL_ is an arm even if it says "Chainaxe" (both confirmed on renders).
ROUND = (25, 28, 32, 40, 50, 60, 65, 80, 90, 100, 130, 160)
OVAL = ((60, 35), (75, 42), (90, 52), (105, 70), (120, 92), (150, 95), (170, 105))
NO_PRINT = re.compile(r"do.?n.?t.?print|not.?intended.?for.?print|not.?for.?print|preview.?only|reference.?preview", re.I)
NAME_RULES = [(re.compile(r"terran_mk", re.I), "Head"), (re.compile(r"arm[rl][_ \d]", re.I), "Arm")]
UNSUP = re.compile(r"un[ _-]?support|non[ _-]?support|no[ _-]?support|without[ _-]?support|\bnosup|\bunsup|\braw\b")
SUP = re.compile(r"pre[ _-]?support|pre[ _-]?sup\b|presup|\bsupported\b|[ _-]sup(ported)?\b|\bsupports\b|_sup[._ ]|^support[ _-]")
RANDOM_TAIL = re.compile(r"[-_ ]?(\d{8}|\d{6,})-\d+-[0-9a-z]+$|^[0-9a-f]{13}_")


def clean(name):
    s = re.sub(r"\.[A-Za-z0-9]{2,8}$", "", name)
    s = RANDOM_TAIL.sub("", s)
    s = re.sub(r"\s*\(\d+\)$", "", s)
    s = re.sub(r"[_]+|(?<=[a-z0-9])-(?=[a-z0-9])", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    if s and s == s.lower():
        s = s.title()
    return s or name


def ensure_columns(db):
    for t, c in (("kits", "search text"), ("files", "search text"), ("kits", "origin text"), ("files", "checked integer default 0"),
                 ("kits", "unit text"), ("kits", "utype text"), ("kits", "era text"), ("kits", "armour text"), ("files", "base_mm text")):
        try:
            db.execute(f"alter table {t} add column {c}")
        except Exception:
            pass


def link_group_files(db):
    """A group kit has no file of its own, so each moved file must keep the path it really came from."""
    n = 0
    for f in db.execute("""select f.id,f.name,f.chain,k.source from files f join kits k on k.id=f.kit_id
                           where k.kind='group' and f.chain not like '["__%'""").fetchall():
        srcs = [r["source"] for r in db.execute("select source from kits where origin=? and state='grouped'", (f["source"],))]
        chain = json.loads(f["chain"])
        hit = [s for s in srcs if s.rsplit("/", 1)[-1] == f["name"]] if not chain else []
        if len(hit) == 1:
            db.execute("update files set chain=? where id=?", (json.dumps(["__from__", hit[0]]), f["id"]))
            n += 1
    db.commit()
    return n


def main():
    db = connect()
    ensure_columns(db)
    labels = json.loads(LABELS.read_text(encoding="utf-8")) if LABELS.exists() else {}

    # Groups of loose parts defined in the review become one kit, without touching the files on disk.
    for g in labels.get("_groups", []):
        key = "group:" + g["title"]
        r = db.execute("select id from kits where source=?", (key,)).fetchone()
        gid = r["id"] if r else db.execute(
            "insert into kits(source,kind,state,folder) values(?,'group','done',?)", (key, g.get("folder", "New Stuff"))).lastrowid
        for src in g["sources"]:
            k = db.execute("select id from kits where source=?", (src,)).fetchone()
            if k:
                for f in db.execute("select id,chain from files where kit_id=?", (k["id"],)).fetchall():
                    db.execute("update files set kit_id=?,chain=? where id=?", (gid, json.dumps(["__from__", src, *json.loads(f["chain"])]), f["id"]))
                db.execute("update kits set origin=?,state='grouped' where id=?", (key, k["id"]))
        labels[key] = {**g, "reviewed": 1}

    link_group_files(db)

    for k in db.execute("select * from kits").fetchall():
        if k["user_edited"]:
            continue
        lab = labels.get(k["source"], {})
        src_name = k["source"].rsplit("/", 1)[-1]
        title = lab.get("title") or clean(src_name)
        db.execute("update kits set title=?,faction=?,category=?,scale=?,description=?,tags=?,reviewed=? where id=?",
                   (title, lab.get("faction"), lab.get("category"), lab.get("scale"), lab.get("description"),
                    ",".join(lab.get("tags", [])), 1 if lab else 0, k["id"]))

    # Parts, support state, tidy names
    up = []
    for f in db.execute("select id,name,dir,user_edited,kit_id from files").fetchall():
        if f["user_edited"]:
            continue
        low = re.sub(r"[._]", " ", f["name"].lower()) + " | " + f["name"].lower()
        d = (f["dir"] or "").lower()
        part = next((n for p, n in NAME_RULES if p.match(f["name"])), None) or next(
            (n for n, p in PARTS if p.search(low)), None) or next(
            (n for n, p in PARTS if p.search(d.rsplit("/", 1)[-1])), None)
        both = f["name"].lower() + " " + d
        sup = "unsupported" if UNSUP.search(both) else "presupported" if SUP.search(both) else None
        up.append((part, sup, clean(f["name"]), f["id"]))
    db.executemany("update files set part=?,support=?,title=? where id=?", up)
    # Parts identified by eye in the review win over filename guesses
    for sha, part in labels.get("_parts", {}).items():
        db.execute("update files set part=? where sha1=? and user_edited=0", (part, sha))

    # (the checked models below win over this and over everything else except edits made in the app)
    # A kit of one model in a figure/vehicle category is a whole model, whatever its filename suggests
    db.execute("""update files set part='Full model' where user_edited=0 and kind='mesh' and kit_id in (
        select k.id from kits k join files f on f.kit_id=k.id
        where k.category in ('Power armour infantry','Terminators','Characters & heroes','Human soldiers',
                             'Monsters & daemons','Walkers & mechs','Vehicles & aircraft','Fantasy')
        group by k.id having sum(f.kind='mesh')=1)""")

    # Models checked one by one (check_batch.py / apply_check.py) have the final word
    db.execute("update files set checked=0")
    db.execute("update files set tags=null where user_edited=0")
    cpath = DATA / "review" / "checked.json"
    for sha, c in (json.loads(cpath.read_text(encoding="utf-8")) if cpath.exists() else {}).items():
        db.execute("update files set checked=1 where sha1=?", (sha,))
        db.execute("""update files set part=?,title=coalesce(?,title),support=coalesce(?,support),tags=coalesce(?,tags)
                      where sha1=? and user_edited=0""", (c["part"], c.get("title"), c.get("support"), c.get("tags"), sha))

    # Files that say themselves they are not for printing
    for r in db.execute("select id,name,tags from files where user_edited=0").fetchall():
        if NO_PRINT.search(r["name"]) and "do not print" not in (r["tags"] or ""):
            db.execute("update files set tags=? where id=?", (", ".join(x for x in (r["tags"], "do not print") if x), r["id"]))

    # Same bytes = same model, wherever it lives. Same name means nothing.
    db.execute("update files set dup_of=null")
    groups = {}
    for f in db.execute("select f.id,f.sha1,k.source from files f join kits k on k.id=f.kit_id where f.sha1 is not null"):
        groups.setdefault(f["sha1"], []).append(f)
    dups = 0
    for g in groups.values():
        if len(g) < 2:
            continue
        g.sort(key=lambda r: (r["source"].startswith("_dup"), r["source"].startswith("New Stuff"), r["id"]))
        for f in g[1:]:
            db.execute("update files set dup_of=? where id=?", (g[0]["id"], f["id"]))
            dups += 1

    # Cover image: reviewed pick, else the biggest model of the kit
    for k in db.execute("select id,source,user_edited from kits where state='done'").fetchall():
        lab = labels.get(k["source"], {})
        pick = None
        if lab.get("cover"):
            r = db.execute("select sha1 from files where kit_id=? and name=? and sha1 is not null", (k["id"], lab["cover"])).fetchone()
            pick = r and r["sha1"]
        if not pick:
            r = db.execute("""select f.sha1 from files f join meshes m on m.sha1=f.sha1
                              where f.kit_id=? and m.error is null order by m.volume desc limit 1""", (k["id"],)).fetchone()
            pick = r and r["sha1"]
        if not pick:  # slicer-only kit: use a slicer preview if there is one
            r = db.execute("select sha1 from files where kit_id=? and sha1 is not null limit 1", (k["id"],)).fetchone()
            pick = r and r["sha1"]
        if pick and not thumb_paths(pick)[0].exists():
            pick = None
        db.execute("update kits set cover=? where id=?", (pick, k["id"]))

    # Which Warhammer unit a kit stands in for (kit review of names, see UNITS_GUIDE.md)
    upath = DATA / "review" / "units.json"
    units = json.loads(upath.read_text(encoding="utf-8")) if upath.exists() else {}
    for src, u in units.items():
        db.execute("update kits set unit=?,utype=?,era=?,armour=? where source=?",
                   (u.get("unit") or None, u.get("type"), u.get("era"), ", ".join(u.get("armour", [])) or None, src))

    # Standard base sizes, measured from the mesh
    db.execute("update files set base_mm=null")
    for f in db.execute("""select f.id,m.dx,m.dy,m.dz from files f join meshes m on m.sha1=f.sha1
                           where f.part='Base' and m.error is null""").fetchall():
        a, b = sorted((f["dx"], f["dy"]), reverse=True)
        hit = next((f"{x} mm" for x in ROUND if abs(a - x) <= 1.5 and abs(b - x) <= 1.5), None) or \
            next((f"{x} x {y} mm" for x, y in OVAL if abs(a - x) <= 2 and abs(b - y) <= 2), None)
        if hit:
            db.execute("update files set base_mm=? where id=?", (hit, f["id"]))

    # Names and details changed by hand in the app win over everything above
    for r in db.execute("select key,fields from user_edits").fetchall():
        fields = json.loads(r["fields"])
        cols = ",".join(f"{k}=?" for k in fields)
        if r["key"].startswith("kit:"):
            db.execute(f"update kits set {cols},user_edited=1 where source=?", list(fields.values()) + [r["key"][4:]])
        else:
            db.execute(f"""update files set {cols},user_edited=1 where id in (select f.id from files f join kits k on k.id=f.kit_id
                           where coalesce(f.sha1,k.source||'|'||f.chain)=?)""", list(fields.values()) + [r["key"]])

    # Search text
    for k in db.execute("select * from kits").fetchall():
        text = " ".join(str(k[c] or "") for c in ("title", "faction", "category", "scale", "description", "tags", "source", "unit", "utype", "era", "armour"))
        db.execute("update kits set search=? where id=?", (text.lower(), k["id"]))
    rows = db.execute("""select f.id,f.name,f.title,f.dir,f.part,f.support,f.tags,f.base_mm,k.search ks
                         from files f join kits k on k.id=f.kit_id""").fetchall()
    db.executemany("update files set search=? where id=?",
                   [((" ".join(str(r[c] or "") for c in ("name", "title", "dir", "part", "support", "tags", "base_mm")) + " " + r["ks"]).lower(),
                     r["id"]) for r in rows])
    db.commit()
    n = db.execute("select count(*) from files").fetchone()[0]
    un = db.execute("select count(*) from files where kind='mesh' and part is null and dup_of is null").fetchone()[0]
    print(f"{n} files, {dups} exact copies, {un} unique models without a part tag")


if __name__ == "__main__":
    main()
