from conftest import login_as


def test_everything_needs_login(client):
    for url in ("/api/models", "/api/users", "/api/wishlists/me", "/api/files/1/view", "/api/admin/users"):
        assert client.get(url).status_code == 401, url
    assert client.get("/api/auth/state").json() == {"auth_mode": "dev", "has_users": False, "user": None}


def test_setup_only_once(admin):
    assert admin.post("/api/auth/setup", json={"username": "zweiter"}).status_code == 403
    me = admin.get("/api/users/me").json()
    assert me["role"] == "admin" and me["username"] == "admin"


def test_login_logout_and_sessions(admin):
    admin.post("/api/admin/users", json={"username": "anna", "display_name": "Anna"})
    login_as(admin, "anna")
    assert admin.get("/api/users/me").json()["username"] == "anna"
    assert admin.get("/api/admin/users").status_code == 403          # kein Admin
    admin.post("/api/auth/logout")
    assert admin.get("/api/users/me").status_code == 401
    assert admin.post("/api/auth/login", json={"username": "gibtsnicht"}).status_code == 401


def test_username_rules(admin):
    for bad in ("ab", "Leer zeichen", "-start", "x" * 40):
        assert admin.post("/api/admin/users", json={"username": bad}).status_code == 400, bad
    assert admin.post("/api/admin/users", json={"username": "Bernd"}).json()["username"] == "bernd"
    assert admin.post("/api/admin/users", json={"username": "BERND"}).status_code == 400   # schon vergeben


def test_last_admin_cannot_be_removed(admin):
    me = admin.get("/api/users/me").json()
    r = admin.patch(f"/api/admin/users/{me['id']}", json={"role": "member"})
    assert r.status_code == 400 and "letzte" in r.json()["detail"]


def test_deactivated_user_is_logged_out(admin):
    uid = admin.post("/api/admin/users", json={"username": "carl"}).json()["id"]
    login_as(admin, "carl")
    assert admin.get("/api/users/me").status_code == 200
    login_as(admin, "admin")
    admin.patch(f"/api/admin/users/{uid}", json={"is_active": False})
    assert admin.post("/api/auth/login", json={"username": "carl"}).status_code == 401


def test_password_part_is_left_open(admin):
    """Bis auth.hash_password implementiert ist, antwortet die API mit 501 statt etwas Unsicheres zu tun."""
    r = admin.post("/api/auth/password", json={"new_password": "geheim123"})
    assert r.status_code == 501


def test_foreign_origin_is_rejected(admin):
    r = admin.post("/api/admin/users", json={"username": "evil"}, headers={"Origin": "https://boese.example"})
    assert r.status_code == 403


def test_profile_update(admin):
    r = admin.patch("/api/users/me", json={"display_name": "Chef", "email": "chef@example.org"})
    assert r.json()["display_name"] == "Chef"
    assert admin.patch("/api/users/me", json={"email": "kaputt"}).status_code == 400
    assert admin.patch("/api/users/me", json={"role": "member"}).json()["role"] == "admin"   # wird ignoriert
