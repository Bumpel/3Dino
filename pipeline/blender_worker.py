"""Headless Blender worker. Run with:
  blender --background --factory-startup --python blender_worker.py -- job.json
job.json: {"out_dir": str, "size": int, "items": [{"id": str, "path": str, "ext": ".stl"}]}
For every item: import, measure, render 6 clay views to <out_dir>/<id>_<view>.png, remove everything,
then update <job>.result.json. Runs on the factory scene, never on a user .blend.
"""
import bpy, sys, json, os, time, math
import numpy as np
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
JOB = argv[0]
job = json.load(open(JOB, encoding="utf-8"))
OUT, SIZE = job["out_dir"], job.get("size", 512)
VIEWS = [("hero", 35, 18), ("front", 0, 0), ("back", 180, 0), ("left", -90, 0), ("right", 90, 0), ("top", 0, 89.9)]
SAMPLE = [None]


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    r = s.render
    r.engine = "BLENDER_WORKBENCH"
    r.resolution_x = r.resolution_y = SIZE
    r.resolution_percentage = 100
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.image_settings.compression = 0
    r.film_transparent = False
    sh = s.display.shading
    sh.light = "STUDIO"
    sh.color_type = "SINGLE"
    sh.single_color = (0.72, 0.70, 0.66)
    sh.show_cavity = True
    sh.cavity_type = "BOTH"
    sh.cavity_ridge_factor = 1.0
    sh.cavity_valley_factor = 1.4
    sh.curvature_ridge_factor = 1.0
    sh.curvature_valley_factor = 1.0
    sh.show_shadows = True
    sh.shadow_intensity = 0.45
    sh.background_type = "VIEWPORT"
    sh.background_color = (0.012, 0.014, 0.018)
    s.display.render_aa = "5"
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam"))
    cam.data.type = "ORTHO"
    s.collection.objects.link(cam)
    s.camera = cam
    return s, cam


def components(tri):
    """Number of connected shells of a triangle index array (numpy pointer jumping)."""
    n = int(tri.max()) + 1
    p = np.arange(n, dtype=np.int64)
    a = np.concatenate([tri[:, 0], tri[:, 1]])
    b = np.concatenate([tri[:, 1], tri[:, 2]])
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
    return int(np.unique(p[np.unique(tri)]).size)


def stats(objs):
    vs, ts, off = [], [], 0
    for o in objs:
        me = o.data
        me.calc_loop_triangles()
        nv, nt = len(me.vertices), len(me.loop_triangles)
        if not nv or not nt:
            continue
        v = np.empty(nv * 3, np.float64)
        me.vertices.foreach_get("co", v)
        v = v.reshape(-1, 3)
        M = np.array(o.matrix_world, dtype=np.float64)
        v = v @ M[:3, :3].T + M[:3, 3]
        t = np.empty(nt * 3, np.int64)
        me.loop_triangles.foreach_get("vertices", t)
        vs.append(v)
        ts.append(t.reshape(-1, 3) + off)
        off += nv
    if not vs:
        return None
    v, t = np.concatenate(vs), np.concatenate(ts)
    lo, hi = v.min(0), v.max(0)
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    area = float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2)
    vol = float(abs(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6))
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), axis=1)
    _, cnt = np.unique(e[:, 0] * (len(v) + 1) + e[:, 1], return_counts=True)
    SAMPLE[0] = v[::max(1, len(v) // 300000)]
    return dict(tris=int(len(t)), verts=int(len(v)), dx=float(hi[0] - lo[0]), dy=float(hi[1] - lo[1]),
                dz=float(hi[2] - lo[2]), area=area, volume=vol, shells=components(t),
                open_edges=int((cnt == 1).sum()))


def load(path, ext):
    before = set(bpy.data.objects)
    if ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (src, dst):
            dst.objects = list(src.objects)
        for o in dst.objects:
            if o is not None and o.type == "MESH" and not o.hide_render:
                bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.update()
        return [o for o in bpy.context.scene.objects if o.type == "MESH"]
    else:
        raise ValueError("unsupported " + ext)
    return [o for o in bpy.data.objects if o not in before and o.type == "MESH"]


def render(s, cam, stem):
    """Fit every view to where the geometry actually is, ignoring stray specks."""
    v = SAMPLE[0]
    for name, az, el in VIEWS:
        a, e = math.radians(az), math.radians(el)
        d = np.array((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
        right = np.cross(d, (0, 0, 1.0))
        right /= np.linalg.norm(right)
        up = np.cross(right, d)
        u, w, depth = v @ right, v @ up, v @ d
        ulo, uhi = np.percentile(u, (0.02, 99.98))
        wlo, whi = np.percentile(w, (0.02, 99.98))
        span = max(uhi - ulo, whi - wlo, 1e-3)
        cam.data.ortho_scale = float(span * 1.1)
        far = float(depth.max() - depth.min()) + 10
        cam.data.clip_start, cam.data.clip_end = 0.01, far * 3
        c = right * (ulo + uhi) / 2 + up * (wlo + whi) / 2 + d * (float(depth.max()) + far)
        cam.location = Vector(c.tolist())
        cam.rotation_euler = Vector(d.tolist()).to_track_quat("Z", "Y").to_euler()
        s.render.filepath = os.path.join(OUT, f"{stem}_{name}.png")
        bpy.ops.render.render(write_still=True)


def clear(objs):
    meshes = [o.data for o in objs]
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for m in meshes:
        if m.users == 0:
            bpy.data.meshes.remove(m)
    bpy.data.orphans_purge(do_recursive=True)


s, cam = setup()
results = {}
for it in job["items"]:
    t0 = time.time()
    objs = []
    try:
        objs = load(it["path"], it["ext"])
        st = stats(objs)
        if st is None:
            raise ValueError("no geometry")
        render(s, cam, it["id"])
        if it.get("export"):
            for o in objs:
                o.select_set(True)
            bpy.ops.wm.stl_export(filepath=it["export"], export_selected_objects=True)
        st["t"] = round(time.time() - t0, 2)
        results[it["id"]] = st
    except Exception as ex:
        results[it["id"]] = {"error": f"{type(ex).__name__}: {ex}"[:300]}
    if it["ext"] == ".blend":
        s, cam = setup()
    else:
        clear(objs)
    with open(JOB + ".result.json", "w", encoding="utf-8") as f:
        json.dump(results, f)
