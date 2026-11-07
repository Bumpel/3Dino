"""Shared core of 3Dino: paths, database schema, archive reading, 3MF conversion."""
import hashlib, json, os, re, shutil, sqlite3, subprocess, sys, tempfile, threading, uuid, zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
import numpy as np

# The exe sits in this folder, so its own location is the root once packaged
ROOT = Path(sys.executable if getattr(sys, "frozen", False) else __file__).resolve().parent


def _config():
    """Paths that differ per computer live in config.json beside the program. See config.example.json."""
    try:
        return json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


CONFIG = _config()
LIB = Path(CONFIG.get("library") or ROOT.parent / "3D_Printstuff")
DATA = ROOT / "data"
DB = DATA / "catalog.db"
THUMBS = DATA / "thumbs"
KITIMG = DATA / "kitimg"
CACHE = DATA / "cache"
CONVERTED = DATA / "converted"
EXPORTS = ROOT / "PrintJobs"
WORK = Path(tempfile.gettempdir()) / "ModelManagerWork"
BLENDER = CONFIG.get("blender") or shutil.which("blender") or "blender"
TAR = r"C:\Windows\System32\tar.exe"

MESH_EXT = {".stl", ".obj", ".3mf", ".blend"}
SLICER_EXT = {".lys", ".chitubox", ".ctb", ".cbddlp", ".photon", ".pwmx", ".pwma", ".goo", ".sl1", ".gcode"}
IMG_EXT = {".jpg", ".jpeg", ".png", ".webp"}
ARCH_EXT = {".zip", ".rar", ".7z"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS kits(
  id INTEGER PRIMARY KEY, source TEXT UNIQUE, kind TEXT, bytes INTEGER, mtime REAL, sha1 TEXT,
  dup_of INTEGER, state TEXT DEFAULT 'pending', error TEXT, folder TEXT,
  title TEXT, faction TEXT, category TEXT, scale TEXT, description TEXT, tags TEXT, cover TEXT,
  reviewed INTEGER DEFAULT 0, user_edited INTEGER DEFAULT 0, search TEXT, origin TEXT,
  unit TEXT, utype TEXT, era TEXT, armour TEXT);
CREATE TABLE IF NOT EXISTS files(
  id INTEGER PRIMARY KEY, kit_id INTEGER, chain TEXT, name TEXT, dir TEXT, ext TEXT, bytes INTEGER,
  sha1 TEXT, kind TEXT, part TEXT, support TEXT, tags TEXT, dup_of INTEGER, title TEXT,
  user_edited INTEGER DEFAULT 0, search TEXT, checked INTEGER DEFAULT 0, base_mm TEXT);
CREATE TABLE IF NOT EXISTS meshes(
  sha1 TEXT PRIMARY KEY, tris INTEGER, verts INTEGER, dx REAL, dy REAL, dz REAL, area REAL, volume REAL,
  shells INTEGER, open_edges INTEGER, error TEXT);
CREATE TABLE IF NOT EXISTS kit_images(kit_id INTEGER, file TEXT);
CREATE TABLE IF NOT EXISTS user_scale(sha1 TEXT PRIMARY KEY, factor REAL);
CREATE TABLE IF NOT EXISTS printlog(id INTEGER PRIMARY KEY, key TEXT, name TEXT, kit TEXT, date TEXT, result TEXT, resin TEXT, settings TEXT, note TEXT, fixed INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, key TEXT, file TEXT, added REAL);
CREATE TABLE IF NOT EXISTS recipes(id INTEGER PRIMARY KEY, name TEXT, faction TEXT, paints TEXT, steps TEXT);
CREATE TABLE IF NOT EXISTS recipe_links(key TEXT PRIMARY KEY, recipe_id INTEGER);
CREATE TABLE IF NOT EXISTS rosters(id INTEGER PRIMARY KEY, name TEXT, faction TEXT, units TEXT);
CREATE TABLE IF NOT EXISTS wishes(id INTEGER PRIMARY KEY, name TEXT, note TEXT, from_kit INTEGER);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE INDEX IF NOT EXISTS i_photos ON photos(key);
CREATE INDEX IF NOT EXISTS i_log ON printlog(key);
CREATE TABLE IF NOT EXISTS user_edits(key TEXT PRIMARY KEY, fields TEXT);
CREATE TABLE IF NOT EXISTS marks(key TEXT PRIMARY KEY, favourite INTEGER DEFAULT 0, printed INTEGER DEFAULT 0, painted INTEGER DEFAULT 0,
  qty INTEGER DEFAULT 0, note TEXT, updated REAL);
CREATE TABLE IF NOT EXISTS lists(id INTEGER PRIMARY KEY, name TEXT, kind TEXT, data TEXT, updated REAL);
CREATE TABLE IF NOT EXISTS scale_fixes(sha1 TEXT PRIMARY KEY, factor REAL, why TEXT, from_mm REAL, to_mm REAL);
CREATE TABLE IF NOT EXISTS flags(key TEXT PRIMARY KEY, name TEXT, kit TEXT, part TEXT, note TEXT, suggested TEXT,
  status TEXT DEFAULT 'open', created REAL, outcome TEXT);
CREATE INDEX IF NOT EXISTS i_files_kit ON files(kit_id);
CREATE INDEX IF NOT EXISTS i_files_sha ON files(sha1);
CREATE INDEX IF NOT EXISTS i_img ON kit_images(kit_id);
"""


def connect():
    DATA.mkdir(exist_ok=True)
    db = sqlite3.connect(DB, timeout=120)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    db.executescript(SCHEMA)
    return db


def sha1_file(p):
    h = hashlib.sha1()
    with open(p, "rb") as f:
        while b := f.read(1 << 22):
            h.update(b)
    return h.hexdigest()


def thumb_paths(sha):
    d = THUMBS / sha[:2]
    return d / f"{sha}.webp", d / f"{sha}_v.webp"


def _junk(name):
    low = name.replace("\\", "/").lower()
    base = low.rsplit("/", 1)[-1]
    return "__macosx/" in low or base.startswith("._") or base == "thumbs.db"


class Entry:
    def __init__(self, chain, size, save):
        self.chain, self.size, self.save = chain, size, save
        self.name = chain[-1].replace("\\", "/").rsplit("/", 1)[-1] if chain else ""
        self.ext = os.path.splitext(self.name)[1].lower()


def _copy_zip(z, info, dest):
    if info.compress_type == 9:
        import deflate64
        deflate64.extract_member(z.filename, info, dest)
        return
    with z.open(info) as s, open(dest, "wb") as d:
        shutil.copyfileobj(s, d, 1 << 22)


def iter_archive(path, chain, tmp, warn, depth=0):
    """Yield an Entry for every useful member, recursing into nested archives.
    Members are only written to generated temp names, never to names taken from the archive."""
    wanted = MESH_EXT | SLICER_EXT | IMG_EXT
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            for i in z.infolist():
                n = i.filename
                if i.is_dir() or _junk(n):
                    continue
                ext = os.path.splitext(n)[1].lower()
                if ext in ARCH_EXT and depth < 4:
                    t = Path(tmp) / f"n{uuid.uuid4().hex}{ext}"
                    try:
                        _copy_zip(z, i, t)
                        yield from iter_archive(t, chain + [n], tmp, warn, depth + 1)
                    except Exception as ex:
                        warn.append(f"nested {n}: {ex}")
                    finally:
                        t.unlink(missing_ok=True)
                elif ext in wanted:
                    yield Entry(chain + [n], i.file_size, lambda dest, i=i: _copy_zip(z, i, dest))
        return
    d = Path(tmp) / f"x{uuid.uuid4().hex}"
    d.mkdir()
    try:
        r = subprocess.run([TAR, "-xf", str(path), "-C", str(d)], capture_output=True, text=True, errors="replace", creationflags=subprocess.CREATE_NO_WINDOW)
        if r.returncode:
            warn.append(f"damaged archive {os.path.basename(str(path))}: {r.stderr.strip()[-160:]}")
        for root, _, files in os.walk(d):
            for f in files:
                p = Path(root) / f
                n = p.relative_to(d).as_posix()
                if _junk(n):
                    continue
                ext = p.suffix.lower()
                if ext in ARCH_EXT and depth < 4:
                    yield from iter_archive(p, chain + [n], tmp, warn, depth + 1)
                elif ext in wanted:
                    yield Entry(chain + [n], p.stat().st_size, lambda dest, p=p: shutil.copyfile(p, dest))
    finally:
        shutil.rmtree(d, ignore_errors=True)


def _read_member(archive, member, dest):
    """Extract one member of a zip or tar-readable archive to dest."""
    if zipfile.is_zipfile(archive):
        try:
            with zipfile.ZipFile(archive) as z:
                _copy_zip(z, z.getinfo(member), dest)
            return
        except NotImplementedError:  # compression Python lacks (for example Deflate64): tar can read it
            Path(dest).unlink(missing_ok=True)
    WORK.mkdir(exist_ok=True)
    d = Path(tempfile.mkdtemp(dir=WORK))
    try:
        subprocess.run([TAR, "-xf", str(archive), "-C", str(d), member], check=True, capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
        got = (d / member).resolve()
        if d.resolve() not in got.parents:   # a crafted archive must never reach files outside its own temp folder
            raise ValueError(f"Unsafe path in archive: {member}")
        shutil.move(str(got), str(dest))
    finally:
        shutil.rmtree(d, ignore_errors=True)


_cache_guard = threading.Lock()
_cache_locks = {}


def extract_chain(source, chain, dest):
    """Fetch a catalogued file (source archive + member chain) to dest. Nested archives are cached."""
    CACHE.mkdir(parents=True, exist_ok=True)
    if chain and chain[0] == "__recovered__":  # saved from a damaged archive, see add_recovered.py
        shutil.copyfile(DATA / "recovered" / chain[1], dest)
        return
    if chain and chain[0] == "__from__":  # moved into a group kit, which has no file of its own
        source, chain = chain[1], chain[2:]
    cur = LIB / source
    if not chain:
        shutil.copyfile(cur, dest)
        return
    for m in chain[:-1]:
        key = hashlib.sha1(f"{cur}|{m}".encode()).hexdigest()
        nxt = CACHE / f"arc_{key}{os.path.splitext(m)[1]}"
        with _cache_guard:
            lock = _cache_locks.setdefault(key, threading.Lock())
        with lock:  # parallel requests for the same nested archive wait for one extraction
            if not nxt.exists():
                t = CACHE / f"{uuid.uuid4().hex}.part"
                try:
                    _read_member(cur, m, t)
                    t.replace(nxt)
                finally:
                    t.unlink(missing_ok=True)
        cur = nxt
    _read_member(cur, chain[-1], dest)


def stl_true_count(path):
    """Some exporters write a wrong triangle count into a binary STL, which makes readers mistake it for text.
    Returns the real count if the header is wrong and the size proves the real one, otherwise None."""
    size = os.path.getsize(path)
    if size < 134 or (size - 84) % 50:
        return None
    with open(path, "rb") as f:
        head = f.read(300)
    if _text_head(head):   # text files can have a size that looks right by chance
        return None
    stated = int.from_bytes(head[80:84], "little")
    true = (size - 84) // 50
    return true if stated != true else None


def _text_head(head):
    low = head.lower()
    return low[:5] == b"solid" and b"facet" in low and b"vertex" in low


def stl_is_text(path):
    """True for a text STL. A binary one can start with "solid" too, so its size has to disagree as well."""
    with open(path, "rb") as f:
        head = f.read(300)
    return _text_head(head) and 84 + int.from_bytes(head[80:84], "little") * 50 != os.path.getsize(path)


STL_RECORD = np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])


def write_stl_records(out, tris):
    """Append (n,3,3) triangles to an open binary STL, with real normals because viewers light by them."""
    rec = np.zeros(len(tris), STL_RECORD)
    rec["v"] = tris
    nrm = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    length = np.linalg.norm(nrm, axis=1, keepdims=True)
    rec["n"] = np.divide(nrm, length, out=np.zeros_like(nrm), where=length > 0)
    rec.tofile(out)


def text_stl_to_binary(src, dest):
    """Text STLs can be hundreds of MB and browsers choke on them, so the viewer gets a binary copy."""
    pat = re.compile(rb"(?i)vertex\s+(\S+)\s+(\S+)\s+(\S+)")
    count, rest = 0, b""
    with open(src, "rb") as f, open(dest, "wb") as out:
        out.write(b"\0" * 84)
        while chunk := f.read(1 << 24):
            buf = rest + chunk
            cut = buf.lower().rfind(b"endfacet")
            if cut < 0:
                rest = buf
                continue
            rest = buf[cut:]
            vals = pat.findall(buf[:cut])
            if vals:
                tris = np.array(vals, dtype=np.float32).reshape(-1, 3, 3)
                write_stl_records(out, tris)
                count += len(tris)
        out.seek(80)
        out.write(count.to_bytes(4, "little"))


def lite_stl(src, dest, target):
    """Writes a lighter copy for overview scenes by merging corners that fall into one grid cell.
    Whole kits can hold 50 million triangles, far more than a browser can draw at once."""
    n = (os.path.getsize(src) - 84) // 50
    rec = np.memmap(src, dtype=STL_RECORD, mode="r", offset=84, shape=(n,))
    step = 1 << 22
    lo, hi = np.full(3, np.inf), np.full(3, -np.inf)
    area = 0.0
    for i in range(0, n, step):
        v = np.asarray(rec["v"][i:i + step], np.float64)
        v = v[np.isfinite(v).all(axis=(1, 2))]
        if len(v):
            lo, hi = np.minimum(lo, v.min((0, 1))), np.maximum(hi, v.max((0, 1)))
            area += float(np.linalg.norm(np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]), axis=1).sum()) / 2
    cell = max((2 * area / target) ** 0.5, float((hi - lo).max()) / 2000, 1e-6)
    for _ in range(4):
        dims = np.ceil((hi - lo) / cell).astype(np.int64) + 2
        keep_v, keep_k = [], []
        for i in range(0, n, step):
            v = np.asarray(rec["v"][i:i + step], np.float32)
            v = v[np.isfinite(v).all(axis=(1, 2))]
            q = ((v - lo) / cell).astype(np.int64)
            k = q[..., 0] + dims[0] * (q[..., 1] + dims[1] * q[..., 2])
            ok = (k[:, 0] != k[:, 1]) & (k[:, 1] != k[:, 2]) & (k[:, 0] != k[:, 2])
            keep_v.append(v[ok])
            keep_k.append(k[ok])
        k = np.concatenate(keep_k)
        ids, inv = np.unique(k, return_inverse=True)
        inv = inv.reshape(-1, 3)
        faces = np.unique(np.sort(inv, axis=1), axis=0, return_index=True)[1]
        if len(faces) <= target * 1.4:
            break
        cell *= 1.35
    corners = np.concatenate(keep_v).reshape(-1, 3)
    flat = inv.ravel()
    weight = np.bincount(flat, minlength=len(ids))
    pts = np.stack([np.bincount(flat, corners[:, a].astype(np.float64), len(ids)) / weight for a in range(3)], 1).astype(np.float32)
    tris = pts[inv[faces]]
    with open(dest, "wb") as out:
        out.write(b"\0" * 80 + len(tris).to_bytes(4, "little"))
        write_stl_records(out, tris)
    del rec


def repair_stl(src, dest, true):
    """Copy an STL with the corrected triangle count. The original file stays as it is."""
    with open(src, "rb") as s, open(dest, "wb") as d:
        d.write(s.read(80))
        s.read(4)
        d.write(int(true).to_bytes(4, "little"))
        shutil.copyfileobj(s, d, 1 << 22)


def scale_stl(path, factor):
    """Scale a binary STL in place. Returns False if the file is not a binary STL."""
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        head = f.read(84)
    n = int.from_bytes(head[80:84], "little")
    if 84 + n * 50 != size:
        n = (size - 84) // 50
        if (size - 84) % 50:
            return False
    rec = np.fromfile(path, dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")], count=n, offset=84)
    rec["v"] *= np.float32(factor)
    with open(path, "wb") as f:
        f.write(head[:80])
        f.write(np.uint32(n).tobytes())
        rec.tofile(f)
    return True


UNIT = {"micron": 0.001, "millimeter": 1, "centimeter": 10, "inch": 25.4, "foot": 304.8, "meter": 1000}


def _tag(e):
    return e.tag.rsplit("}", 1)[-1]


def _path_attr(e):
    return next((v for k, v in e.attrib.items() if k.rsplit("}", 1)[-1] == "path"), None)


def convert_3mf(path, out):
    """Flatten a .3mf (build items, components, multi-file production extension) to a binary STL."""
    objs, build, unit = {}, [], 1.0
    with zipfile.ZipFile(path) as z:
        models = [n for n in z.namelist() if n.lower().endswith(".model")]
        for mf in models:
            V, T, comps = [], [], []
            with z.open(mf) as f:
                for ev, e in ET.iterparse(f, events=("start", "end")):
                    t = _tag(e)
                    if ev == "start":
                        if t == "model":
                            unit = UNIT.get(e.get("unit", "millimeter"), 1.0)
                        continue
                    if t == "vertex":
                        V.append((float(e.get("x")), float(e.get("y")), float(e.get("z"))))
                        e.clear()
                    elif t == "triangle":
                        T.append((int(e.get("v1")), int(e.get("v2")), int(e.get("v3"))))
                        e.clear()
                    elif t == "component":
                        comps.append(((_path_attr(e) or "/" + mf).lstrip("/"), e.get("objectid"), e.get("transform")))
                    elif t == "object":
                        objs[(mf, e.get("id"))] = (np.array(V, np.float32).reshape(-1, 3),
                                                   np.array(T, np.int64).reshape(-1, 3), comps)
                        V, T, comps = [], [], []
                        e.clear()
                    elif t == "item":
                        build.append(((_path_attr(e) or "/" + mf).lstrip("/"), e.get("objectid"), e.get("transform")))

    def mat(s):
        if not s:
            return np.eye(3), np.zeros(3)
        m = np.array(s.split(), float)
        return m[:9].reshape(3, 3), m[9:12]

    tris = []

    def add(key, R, tr, depth=0):
        o = objs.get(key)
        if o is None or depth > 12:
            return
        v, t, comps = o
        if len(t):
            tris.append((v @ R + tr)[t].astype(np.float32))
        for mf, oid, s in comps:
            r2, t2 = mat(s)
            add((mf, oid), r2 @ R, t2 @ R + tr, depth + 1)

    for mf, oid, s in build:
        r, t = mat(s)
        add((mf, oid), r, t)
    if not tris:
        raise ValueError("3mf has no mesh")
    a = np.concatenate(tris) * unit
    rec = np.zeros(len(a), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["v"] = a
    with open(out, "wb") as f:
        f.write(b"\0" * 80)
        f.write(np.uint32(len(a)).tobytes())
        rec.tofile(f)
