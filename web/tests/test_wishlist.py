import json

from conftest import login_as

OLD_FORMAT = [
    {"id": "nemesisklaue", "name": "Kill Team: Nemesisklaue", "shop": "Taschengelddieb",
     "url": "https://taschengelddieb.de/products/nemesisklaue", "price": 54.4, "cur": "EUR", "note": "statt 64,00 €",
     "cat": "kits", "faction": "Night Lords", "desc": "10 Night Lords", "avail": "Ausverkauft", "stock": "out", "added": "2026-11-28"},
    {"id": "af-banner", "name": "Legion Banner", "shop": "Archie's Forge", "url": "https://www.archiesforge.co.uk/products/banner",
     "price": 12.79, "cur": "EUR", "cat": "weapons", "stock": "in", "added": "2026-11-28"},
    {"id": "gw", "name": "Warhammer-Seite", "shop": "Shop", "url": "https://www.warhammer.com", "price": None, "cat": "links", "stock": "unknown"},
    {"id": "kaputt", "name": "", "cat": "kits"},
]


def test_import_totals_and_reimport(admin):
    r = admin.post("/api/wishlist/import", json={"items": OLD_FORMAT}).json()
    assert (r["added"], r["updated"], len(r["errors"])) == (3, 0, 1)
    data = admin.get("/api/wishlists/me").json()
    t = data["totals"]
    assert t["open"] == 2 and t["sum"] == 67.19 and t["sum_available"] == 12.79   # Links zählen nicht mit
    assert {s["shop"] for s in t["shops"]} == {"Taschengelddieb", "Archie's Forge"}
    item = next(i for i in data["items"] if i["ext_id"] == "nemesisklaue")
    assert (item["category"], item["stock"], item["description"]) == ("kits", "out", "10 Night Lords")
    assert next(i for i in data["items"] if i["ext_id"] == "gw")["auto_check"] is False

    changed = [dict(OLD_FORMAT[0], price=49.0)]
    r = admin.post("/api/wishlist/import", json={"items": changed}).json()
    assert (r["added"], r["updated"]) == (0, 1)
    assert len(admin.get("/api/wishlists/me").json()["items"]) == 3


def test_export_roundtrip(admin):
    admin.post("/api/wishlist/import", json={"items": OLD_FORMAT[:2]})
    exported = json.loads(admin.get("/api/wishlist/export").text)
    assert [e["id"] for e in exported] == ["nemesisklaue", "af-banner"]
    assert exported[0]["cat"] == "kits" and exported[0]["cur"] == "EUR"
    admin.post("/api/admin/users", json={"username": "emil"})
    login_as(admin, "emil")
    assert admin.post("/api/wishlist/import", json={"items": exported}).json()["added"] == 2


def test_crud_and_ownership(admin):
    it = admin.post("/api/wishlist/items", json={"name": "Farben", "url": "https://shop.example/p/1", "price": "12,50"}).json()
    assert it["price"] == 12.5 and it["shop"] == "shop.example" and it["category"] == "other"
    assert admin.post("/api/wishlist/items", json={"name": "x", "url": "javascript:alert(1)"}).status_code == 400
    assert admin.post("/api/wishlist/items", json={"name": "x", "category": "quatsch"}).status_code == 400
    it = admin.patch(f"/api/wishlist/items/{it['id']}", json={"bought": True, "price": 11}).json()
    assert it["bought"] is True
    assert [h["price"] for h in admin.get(f"/api/wishlist/items/{it['id']}/history").json()] == [12.5, 11.0]

    me = admin.get("/api/users/me").json()["id"]
    admin.post("/api/admin/users", json={"username": "frida"})
    login_as(admin, "frida")
    assert admin.get(f"/api/wishlists/{me}").json()["is_mine"] is False      # ansehen geht
    assert admin.patch(f"/api/wishlist/items/{it['id']}", json={"name": "meins"}).status_code == 403
    assert admin.delete(f"/api/wishlist/items/{it['id']}").status_code == 403


def test_foreign_currency_is_converted(admin, client):
    from threedino_web.db import connect, set_setting
    db = connect(client.app.state.settings.db_path)
    set_setting(db, "ecb_rates", json.dumps({"fetched": 9e12, "rates": {"GBP": 0.8}}))
    db.close()
    it = admin.post("/api/wishlist/items", json={"name": "Bits", "price": 10, "currency": "GBP"}).json()
    assert it["price_eur"] == 12.5
    assert admin.get("/api/wishlists/me").json()["totals"]["sum"] == 12.5
