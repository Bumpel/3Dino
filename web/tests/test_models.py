import io
import zipfile

from conftest import login_as, make_stl

PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 64


def upload(client, files, **fields):
    data = {"title": "Testmodell", **fields}
    return client.post("/api/models", data=data, files=[("files", f) for f in files])


def test_upload_view_download(admin):
    r = upload(admin, [("tetra.stl", make_stl(), "model/stl")], faction="Night Lords")
    assert r.status_code == 200, r.text
    mid = r.json()["id"]
    m = admin.get(f"/api/models/{mid}").json()
    f = m["files"][0]
    assert (f["tris"], f["dx"], f["dz"]) == (4, 10.0, 10.0)
    assert abs(f["volume"] - 166.7) < 0.1
    v = admin.get(f"/api/files/{f['id']}/view")
    assert v.headers["x-mesh-format"] == ".stl" and v.content == make_stl()
    d = admin.get(f"/api/files/{f['id']}/download")
    assert "tetra.stl" in d.headers["content-disposition"]


def test_zip_is_unpacked_safely(admin, settings):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Kit/teil1.stl", make_stl())
        z.writestr("../../ausbruch.stl", make_stl())
        z.writestr("__MACOSX/._teil1.stl", b"junk")
        z.writestr("liesmich.txt", "nicht nötig")
    mid = upload(admin, [("kit.zip", buf.getvalue(), "application/zip")]).json()["id"]
    names = sorted(f["original_name"] for f in admin.get(f"/api/models/{mid}").json()["files"])
    assert names == ["Kit/teil1.stl", "ausbruch.stl"]
    # Alles liegt im Ordner des Modells, nichts daneben
    stored = list(settings.data_dir.rglob("*.stl"))
    assert stored and all(p.parent == settings.models_dir / str(mid) for p in stored)


def test_bad_files_are_rejected(admin):
    assert upload(admin, [("virus.exe", b"MZ", "application/octet-stream")]).status_code == 400
    assert upload(admin, [("leer.zip", b"PK\x05\x06" + b"\0" * 18, "application/zip")]).status_code == 400
    assert admin.get("/api/models").json()["total"] == 0   # nichts halb Angelegtes bleibt übrig


def test_broken_stl_is_kept_with_error(admin):
    mid = upload(admin, [("kaputt.stl", b"x" * 200, "model/stl")]).json()["id"]
    f = admin.get(f"/api/models/{mid}").json()["files"][0]
    assert f["error"]


def test_text_stl_and_3mf_are_converted(admin):
    text = "solid t\n facet normal 0 0 1\n  outer loop\n   vertex 0 0 0\n   vertex 5 0 0\n   vertex 0 5 0\n  endloop\n endfacet\nendsolid t\n"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("3D/3dmodel.model", """<?xml version="1.0"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
          <resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="20" y="0" z="0"/>
          <vertex x="0" y="20" z="0"/><vertex x="0" y="0" z="20"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/>
          <triangle v1="0" v2="1" v3="3"/><triangle v1="0" v2="2" v3="3"/><triangle v1="1" v2="2" v3="3"/></triangles></mesh></object></resources>
          <build><item objectid="1"/></build></model>""")
    mid = upload(admin, [("text.stl", text.encode(), "model/stl"), ("teil.3mf", buf.getvalue(), "model/3mf")]).json()["id"]
    files = admin.get(f"/api/models/{mid}").json()["files"]
    assert all(f["converted"] and not f["error"] for f in files), files
    three = next(f for f in files if f["ext"] == ".3mf")
    assert three["dx"] == 20.0
    assert admin.get(f"/api/files/{three['id']}/view").headers["x-mesh-format"] == ".stl"


def test_search_filter_and_permissions(admin):
    upload(admin, [("a.stl", make_stl(), "model/stl")], title="Raptor Trupp", faction="Night Lords", tags="Sprungmodul")
    upload(admin, [("b.stl", make_stl(), "model/stl")], title="Ork Boy", faction="Orks")
    assert admin.get("/api/models?q=sprung").json()["total"] == 1
    assert admin.get("/api/models?faction=Orks").json()["items"][0]["title"] == "Ork Boy"
    assert admin.get("/api/models?q=b.stl").json()["total"] == 1      # Dateinamen sind durchsuchbar
    assert admin.get("/api/models?q=100%25").json()["total"] == 0     # % ist kein Platzhalter
    mid = admin.get("/api/models?q=raptor").json()["items"][0]["id"]

    admin.post("/api/admin/users", json={"username": "dora"})
    login_as(admin, "dora")
    assert admin.get(f"/api/models/{mid}").json()["can_edit"] is False
    assert admin.patch(f"/api/models/{mid}", json={"title": "Meins"}).status_code == 403
    assert admin.delete(f"/api/models/{mid}").status_code == 403
    assert admin.put(f"/api/models/{mid}/thumbnail", content=PNG, headers={"Content-Type": "image/png"}).status_code == 403


def test_thumbnail(admin):
    mid = upload(admin, [("a.stl", make_stl(), "model/stl")]).json()["id"]
    assert admin.put(f"/api/models/{mid}/thumbnail", content=b"GIF89a", headers={"Content-Type": "image/gif"}).status_code == 400
    assert admin.put(f"/api/models/{mid}/thumbnail", content=b"nope", headers={"Content-Type": "image/png"}).status_code == 400
    name = admin.put(f"/api/models/{mid}/thumbnail", content=PNG, headers={"Content-Type": "image/png"}).json()["thumbnail"]
    assert admin.get(f"/api/models/{mid}/thumbnail/{name}").content == PNG
    assert admin.get(f"/api/models").json()["items"][0]["thumbnail"] == name


def test_delete_model_removes_files(admin, settings):
    mid = upload(admin, [("a.stl", make_stl(), "model/stl")]).json()["id"]
    folder = settings.models_dir / str(mid)
    assert any(folder.iterdir())
    assert admin.delete(f"/api/models/{mid}").status_code == 200
    assert not folder.exists()
    assert admin.get(f"/api/models/{mid}").status_code == 404
