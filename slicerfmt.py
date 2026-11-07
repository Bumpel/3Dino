"""Read meshes out of slicer files.

.lys (Lychee): 4 ints, a JSON table of stored files, then the files. Each mesh is stored as a `<hash>.bin`:
five uint32 (version, 12, index count, float count, 0), the triangle indices, then the vertex floats.
scene.bin, which holds placement and supports, is obfuscated, so meshes come out in their own coordinates."""
import json, os, struct
import numpy as np


def lys_table(f):
    head = f.read(16)
    total, n = int.from_bytes(head[4:8], "little"), int.from_bytes(head[12:16], "little")
    table = json.loads(f.read(n))["mangoFiles"]
    return table, 8 + total


def lys_meshes(path):
    """Yield (vertices float32 Nx3, triangles int64 Mx3) for every mesh stored in a .lys file."""
    with open(path, "rb") as f:
        table, start = lys_table(f)
        for name, e in table.items():
            if not name.endswith(".bin") or name == "scene.bin" or name.endswith("_islands.bin"):
                continue
            size = int(e["size"])
            f.seek(start + int(e["offset"]))
            head = f.read(20)
            ntri = struct.unpack("<I", head[:4])[0]
            if 4 + 48 * ntri == size:  # older layout: per triangle 3 corners then the normal, reversed winding
                f.seek(start + int(e["offset"]) + 4)
                a = np.fromfile(f, "<f4", ntri * 12).reshape(-1, 12)
                yield a[:, :9].reshape(-1, 3, 3)[:, ::-1].reshape(-1, 3).copy(), np.arange(ntri * 3, dtype=np.int64).reshape(-1, 3)
                continue
            ver, unit, nidx, nflt, zero = struct.unpack("<5I", head)
            if 20 + 4 * nidx + 4 * nflt != size or nidx % 3 or nflt % 3:
                raise ValueError(f"{name}: unknown layout {ver},{unit},{nidx},{nflt},{zero} size {size}")
            idx = np.fromfile(f, "<u4", nidx).astype(np.int64).reshape(-1, 3)
            v = np.fromfile(f, "<f4", nflt).reshape(-1, 3)
            if len(idx) and int(idx.max()) >= len(v):
                raise ValueError(f"{name}: index out of range")
            yield v, idx


def write_stl(meshes, out):
    """Write meshes to one binary STL, side by side so that parts stored at the origin do not overlap."""
    tris, x = [], 0.0
    gap = None
    for v, t in meshes:
        lo, hi = v.min(0), v.max(0)
        gap = gap or max(float((hi - lo).max()) * 0.1, 1.0)
        tris.append((v + np.array((x - lo[0], 0, 0), np.float32))[t])
        x += float(hi[0] - lo[0]) + gap
    if not tris:
        raise ValueError("no mesh in file")
    a = np.concatenate(tris)
    rec = np.zeros(len(a), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["v"] = a
    with open(out, "wb") as f:
        f.write(b"\0" * 80)
        f.write(np.uint32(len(a)).tobytes())
        rec.tofile(f)
    return len(tris), len(a)


def chitubox_meshes(path):
    """Yield (vertices, triangles) per model of a .chitubox project. The header points at a table of entries:
    a 256-byte name, position, then offsets of a support block and of a plain triangle list (9 floats each)."""
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        head = f.read(16)
        if head[:4] != bytes.fromhex("431223ab"):
            raise ValueError("not a chitubox project")
        cur = int.from_bytes(head[8:12], "little")
        seen = 0
        while cur + 280 <= size:
            f.seek(cur + 268)
            o1, o2, s2 = struct.unpack("<3I", f.read(12))
            if not (cur < o1 and cur < o2 and s2 and s2 % 36 == 0 and o2 + s2 <= size):
                break
            f.seek(o2)
            a = np.fromfile(f, "<f4", s2 // 4).reshape(-1, 3)
            seen += 1
            yield a, np.arange(len(a), dtype=np.int64).reshape(-1, 3)
            cur = cur + 680 if cur + 680 < min(o1, o2) else max(o1, o2 + s2)
            if cur == o1:  # the mesh came first and the support block runs to the end
                break
        if not seen:
            raise ValueError("no model table found")


def _ctb_key(seed, layer, n):
    """Keystream of a CTB layer. Each 32-bit key is used byte by byte, then advanced."""
    m = 0xFFFFFFFF
    init = (seed * 0x2D83CDAC + 0xD8A83423) & m
    key = ((layer * 0x1E1530CD + 0xEC3D47CD) * init) & m
    words = -(-n // 4)
    k = (key + init * np.arange(words, dtype=np.uint64)) & np.uint64(m)
    return k.astype("<u4").view(np.uint8)[:n]


def ctb_layer(data, w, h):
    """Decode one RLE layer into a boolean image. Returns None if the pixel count does not add up."""
    out = np.zeros(w * h, bool)
    n, pos, end = 0, 0, len(data)
    while n < end:
        code = data[n]
        n += 1
        run = 1
        if code & 0x80:
            code &= 0x7F
            s = data[n]
            n += 1
            if not s & 0x80:
                run = s
            elif s & 0xC0 == 0x80:
                run = (s & 0x3F) << 8 | data[n]
                n += 1
            elif s & 0xE0 == 0xC0:
                run = (s & 0x1F) << 16 | data[n] << 8 | data[n + 1]
                n += 2
            elif s & 0xF0 == 0xE0:
                run = (s & 0x0F) << 24 | data[n] << 16 | data[n + 1] << 8 | data[n + 2]
                n += 3
        if code >= 64:
            out[pos:pos + run] = True
        pos += run
    return out.reshape(h, w) if pos == w * h else None


def ctb_volume(path, step=4):
    """Rebuild a sliced .ctb as a voxel grid. Returns (bool volume z,y,x, voxel size in mm per axis)."""
    with open(path, "rb") as f:
        b = f.read(120)
        if b[:4] != bytes.fromhex("8600fd12"):
            raise ValueError("encrypted CTB format")
        i = struct.unpack("<30I", b)
        fl = struct.unpack("<30f", b)
        bedx, bedy, lh = fl[2], fl[3], fl[8]
        w, h, table, layers, seed = i[13], i[14], i[16], i[17], i[25]
        f.seek(table)
        defs = np.frombuffer(f.read(36 * layers), dtype=[("z", "<f4"), ("e", "<f4"), ("o", "<f4"), ("off", "<u4"), ("len", "<u4"), ("x", "<u4", 4)])
        hh, ww = h // step, w // step
        vol = np.zeros((-(-layers // step), hh, ww), bool)
        for n in range(layers):
            f.seek(int(defs["off"][n]))
            raw = np.frombuffer(f.read(int(defs["len"][n])), np.uint8)
            if seed:
                raw = raw ^ _ctb_key(seed, n, len(raw))
            img = ctb_layer(raw.tobytes(), w, h)
            if img is None:
                raise ValueError(f"layer {n} does not decode")
            vol[n // step] |= img[:hh * step, :ww * step].reshape(hh, step, ww, step).any((1, 3))
    return vol, (bedx / w * step, bedy / h * step, lh * step)


def voxels_to_triangles(vol, size):
    """Boundary faces of a voxel grid as a triangle list, in mm."""
    v = np.pad(vol, 1)
    quads = []
    for axis in range(3):
        d = v[tuple(slice(1, None) if a == axis else slice(None) for a in range(3))].astype(np.int8) \
            - v[tuple(slice(None, -1) if a == axis else slice(None) for a in range(3))].astype(np.int8)
        for sign in (1, -1):
            idx = np.argwhere(d == sign).astype(np.float32)
            if not len(idx):
                continue
            a, b = (axis + 1) % 3, (axis + 2) % 3
            ca, cb = np.zeros(3, np.float32), np.zeros(3, np.float32)
            ca[a] = cb[b] = 1
            p = idx.copy()
            p[:, axis] += 1
            p[:, [x for x in range(3) if x != axis]] += 0
            c = [p, p + ca, p + ca + cb, p + cb]
            if sign < 0:
                c = c[::-1]
            quads.append(np.stack([c[0], c[1], c[2], c[0], c[2], c[3]], 1).reshape(-1, 3, 3))
    t = np.concatenate(quads)[:, :, ::-1] * np.array(size, np.float32)  # z,y,x index order to x,y,z
    return t.reshape(-1, 3), np.arange(t.shape[0] * 3, dtype=np.int64).reshape(-1, 3)


def slicer_to_stl(path, ext, out):
    """Convert a slicer file to a binary STL. Returns (models, triangles)."""
    if ext == ".lys":
        return write_stl(lys_meshes(path), out)
    if ext == ".chitubox":
        return write_stl(chitubox_meshes(path), out)
    if ext == ".ctb":
        vol, size = ctb_volume(path)
        return write_stl([voxels_to_triangles(vol, size)], out)
    raise ValueError("no mesh reader for " + ext)
