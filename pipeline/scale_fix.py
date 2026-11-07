"""Work out the right scale for models whose file size is wrong, and how sure that is.
Evidence in order: an identical twin at another size in the same kit, a kit-wide unit error shown by a base whose
filename states its size, a size in the filename, a clean unit factor against similar parts, then an estimate.
Files that are wrong together share one factor, so parts of a kit stay in proportion to each other.
Result goes to the scale_fixes table. Nothing is changed until the user exports with size fixes on."""
import re, statistics, sys
from collections import Counter
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from mmcore import *

CLEAN = [0.01, 0.1, 10, 100, 1 / 25.4, 25.4, 0.5, 2]
TOL = 0.25


def big(r):
    return max(r["dx"], r["dy"], r["dz"])


def shape(r):
    a = sorted((r["dx"], r["dy"], r["dz"]))
    return a[0] / max(a[2], 1e-9), a[1] / max(a[2], 1e-9)


def stated(r):
    m = re.search(r"(\d{2,3}) ?mm", r["name"].lower())
    return float(m[1]) if m and r["part"] == "Base" else None


def main():
    db = connect()
    rows = [dict(r) for r in db.execute("""select f.name,f.part,f.sha1,f.tags,f.kit_id,k.title kit,m.tris,m.dx,m.dy,m.dz
        from files f join kits k on k.id=f.kit_id join meshes m on m.sha1=f.sha1 where f.dup_of is null and m.error is null""")]
    kits = {}
    for r in rows:
        kits.setdefault(r["kit_id"], []).append(r)
    bad = lambda r: "check size" in (r["tags"] or "")
    fixes, left = {}, []
    for kid, items in kits.items():
        flagged = [r for r in items if bad(r)]
        if not flagged:
            continue
        good = [r for r in items if not bad(r)]
        # Everything in the kit is off: a base with a stated size gives the unit error of the whole kit
        ratios = [stated(r) / big(r) for r in flagged if stated(r)]
        unit = next((c for c in CLEAN if ratios and abs(statistics.median(ratios) / c - 1) < TOL), None)
        if unit and len(good) < len(flagged):
            for r in flagged:
                fixes[r["sha1"]] = (unit, f"a base in this kit named {stated(next(x for x in flagged if stated(x))):.0f} mm is stored at the wrong size, so the whole kit is off by this factor", r)
            continue
        by = {}
        for r in flagged:
            twin = [p for p in good if p["tris"] == r["tris"] and abs(shape(p)[0] - shape(r)[0]) < 0.01 and abs(shape(p)[1] - shape(r)[1]) < 0.01]
            if twin:
                fixes[r["sha1"]] = (big(twin[0]) / big(r), f"the same model is in this kit at the right size ({twin[0]['name']})", r)
            elif stated(r):
                fixes[r["sha1"]] = (stated(r) / big(r), f"the filename says {stated(r):.0f} mm", r)
            else:
                by.setdefault(r["part"], []).append(r)
        for part, group in by.items():
            same = [big(p) for p in good if p["part"] == part]
            if not same:
                left += group
                continue
            med, own = statistics.median(same), statistics.median(big(r) for r in group)
            raw = med / own
            clean = next((c for c in CLEAN if abs(raw / c - 1) < TOL), None)
            if clean:
                why = f"a clean unit factor that matches {len(same)} similar parts in this kit (about {med:.0f} mm)"
            elif abs(raw - 1) > 0.5:
                why = f"an estimate from {len(same)} similar parts in this kit (about {med:.0f} mm)"
            else:
                left += group
                continue
            for r in group:
                fixes[r["sha1"]] = (clean or raw, why, r)
    db.execute("delete from scale_fixes")
    db.executemany("insert or replace into scale_fixes values(?,?,?,?,?)",
                   [(k, round(f, 5), w, round(big(r), 1), round(big(r) * f, 1)) for k, (f, w, r) in fixes.items()])
    # A size the user chose in the comparison beats every estimate
    for r in db.execute("select u.sha1,u.factor,m.dx,m.dy,m.dz from user_scale u join meshes m on m.sha1=u.sha1").fetchall():
        big_mm = big(r)
        if abs(r["factor"] - 1) < 1e-3:   # the user wants this file at its own size
            db.execute("delete from scale_fixes where sha1=?", (r["sha1"],))
            continue
        db.execute("insert or replace into scale_fixes values(?,?,?,?,?)", (r["sha1"], r["factor"], "your own choice of size", round(big_mm, 1), round(big_mm * r["factor"], 1)))
    db.commit()
    c = Counter(re.sub(r"\d+|\(.*\)", "", w)[:44] for f, w, r in fixes.values())
    print(len(fixes), "fixes;", len(left), "flagged with no safe factor")
    for k, v in c.most_common():
        print(f"  {v:3} {k}")
    print("no factor:", [(r["kit"][:22], r["name"][:30], round(big(r), 1)) for r in left][:12])
    print("samples:", [(r["kit"][:18], r["name"][:18], round(big(r)), round(big(r) * f, 1)) for f, w, r in list(fixes.values())[::max(len(fixes) // 12, 1)]])


if __name__ == "__main__":
    main()
