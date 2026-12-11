"""Tests der Preisprüfung ohne echte Netzwerkanfragen: FakeHttp liefert vorbereitete Antworten."""
import json

import pytest

from threedino_web import wishlist
from threedino_web.db import connect
from threedino_web.prices import checker, currency, shops
from threedino_web.prices.http import Blocked, Response


class FakeHttp:
    def __init__(self, pages):
        self.pages = pages
        self.calls = []

    def get(self, url, accept="*/*"):
        self.calls.append(url)
        for key, val in self.pages.items():
            if url.startswith(key):
                if isinstance(val, Exception):
                    raise val
                body = val if isinstance(val, (bytes, str)) else json.dumps(val)
                return Response(200, "application/json" if not isinstance(val, str) else "text/html",
                                body.encode() if isinstance(body, str) else body)
        raise RuntimeError(f"unerwartete Anfrage: {url}")


SHOPIFY_JSON = {"product": {"title": "Helmet Bat Wings", "variants": [
    {"id": 1, "price": "12.00", "compare_at_price": None, "price_currency": "GBP"},
    {"id": 2, "price": "10.00", "compare_at_price": "14.00", "price_currency": "GBP"}]}}
SHOPIFY_JS = {"title": "Helmet Bat Wings", "available": True, "variants": [{"id": 1, "available": True}, {"id": 2, "available": False}]}
WOO = [{"name": "Rubric Marines &#8211; Physical", "is_in_stock": True,
        "prices": {"price": "750", "regular_price": "900", "currency_code": "EUR", "currency_minor_unit": 2}}]
JSONLD = """<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},
  {"@type":"Product","name":"Green Stuff 20 cm","offers":{"@type":"Offer","price":"14.25","priceCurrency":"EUR",
  "availability":"https://schema.org/OutOfStock"}}]}</script></head></html>"""
META = """<meta property="og:title" content="Pinsel Set"><meta property="product:price:amount" content="1.234,50">
  <meta property="product:price:currency" content="EUR">"""


def test_adapter_choice():
    assert shops.pick_adapter("https://taschengelddieb.de/products/x") == "shopify"
    assert shops.pick_adapter("https://www.archiesforge.co.uk/products/x") == "shopify"
    assert shops.pick_adapter("https://deadlyprintstudio.com/x/") == "woocommerce"
    assert shops.pick_adapter("https://www.etsy.com/de-en/listing/1") == "skip"
    assert shops.pick_adapter("https://de.amazon.de/dp/1") == "skip"
    assert shops.pick_adapter("https://neuer-shop.example/products/abc") == "shopify?"
    assert shops.pick_adapter("https://neuer-shop.example/artikel/abc") == "html"


def test_shopify_uses_currency_and_variant():
    http = FakeHttp({"https://www.archiesforge.co.uk/products/bat.json": SHOPIFY_JSON,
                     "https://www.archiesforge.co.uk/products/bat.js": SHOPIFY_JS})
    o = shops.fetch_offer("https://www.archiesforge.co.uk/products/bat", http)
    assert (o.price, o.currency, o.compare, o.available) == (10.0, "GBP", 14.0, False)   # günstigste Variante
    o = shops.fetch_offer("https://www.archiesforge.co.uk/products/bat?variant=1", http)
    assert (o.price, o.available) == (12.0, True)


def test_woocommerce():
    http = FakeHttp({"https://deadlyprintstudio.com/wp-json/": WOO})
    o = shops.fetch_offer("https://deadlyprintstudio.com/chaos-rubric-marines/", http)
    assert (o.price, o.compare, o.currency, o.available, o.name) == (7.5, 9.0, "EUR", True, "Rubric Marines – Physical")


def test_html_jsonld_and_meta():
    o = shops.parse_html(JSONLD)
    assert (o.price, o.currency, o.available, o.name) == (14.25, "EUR", False, "Green Stuff 20 cm")
    o = shops.parse_html(META)
    assert (o.price, o.currency, o.name) == (1234.5, "EUR", "Pinsel Set")
    with pytest.raises(shops.NoData):
        shops.parse_html("<html>kein Preis</html>")


def test_unknown_shopify_like_falls_back_to_html():
    http = FakeHttp({"https://neu.example/products/a.json": "<html>Nein</html>", "https://neu.example/products/a": JSONLD})
    assert shops.fetch_offer("https://neu.example/products/a", http).source == "json-ld"


def test_ecb_parse_and_convert():
    rates = currency.parse_ecb("<Cube currency='USD' rate='1.0855'/><Cube currency='GBP' rate='0.83418'/>")
    assert rates == {"USD": 1.0855, "GBP": 0.83418}
    assert currency.to_eur(10, "GBP", rates) == 11.99
    assert currency.to_eur(10, "EUR", {}) == 10
    assert currency.to_eur(10, "JPY", rates) is None


def _setup_items(settings):
    db = connect(settings.db_path)
    db.execute("INSERT INTO users(username, display_name, created_at) VALUES('a','A',0),('b','B',0)")
    url = "https://taschengelddieb.de/products/nemesisklaue"
    i1 = wishlist.create(db, 1, {"name": "Nemesisklaue", "url": url, "price": 64, "stock": "in"})
    i2 = wishlist.create(db, 2, {"name": "Nemesisklaue (B)", "url": url, "price": 64})
    i3 = wishlist.create(db, 1, {"name": "Etsy-Ding", "url": "https://www.etsy.com/listing/1", "price": 5})
    i4 = wishlist.create(db, 1, {"name": "Kaputter Shop", "url": "https://deadlyprintstudio.com/weg/", "price": 5})
    i5 = wishlist.create(db, 1, {"name": "Schon gekauft", "url": url, "price": 1, "bought": True})
    db.close()
    return i1, i2, i3, i4, i5


def test_full_run(client, settings):
    i1, i2, i3, i4, i5 = _setup_items(settings)
    http = FakeHttp({
        "https://www.ecb.europa.eu": "<Cube currency='GBP' rate='0.8'/>",
        "https://taschengelddieb.de/products/nemesisklaue.json": {"product": {"title": "N", "variants": [
            {"id": 9, "price": "54.40", "compare_at_price": "64.00", "price_currency": "EUR"}]}},
        "https://taschengelddieb.de/products/nemesisklaue.js": {"available": False, "variants": [{"id": 9, "available": False}]},
        "https://deadlyprintstudio.com/": Blocked("Shop blockiert automatische Abfragen (HTTP 403)"),
    })
    run = checker.run_check(settings.db_path, settings, http=http, sleep=lambda s: None)
    assert (run["checked"], run["changed"], run["skipped"], run["errors"]) == (2, 2, 1, 1)
    # gleiche URL nur einmal abgefragt (+ .js für den Lagerstand), gekaufte gar nicht
    assert http.calls.count("https://taschengelddieb.de/products/nemesisklaue.json") == 1

    db = connect(settings.db_path)
    a = wishlist.get(db, i1)
    assert (a["price"], a["previous_price"], a["compare_price"], a["stock"], a["check_status"]) == (54.4, 64.0, 64.0, "out", "ok")
    assert wishlist.get(db, i3)["check_status"] == "skipped"
    assert "403" in wishlist.get(db, i4)["check_message"]
    assert wishlist.get(db, i5)["checked_at"] is None
    assert [h["price"] for h in wishlist.history(db, i1)] == [64.0, 54.4]
    assert tuple(db.execute("SELECT trigger, finished_at IS NOT NULL FROM price_runs").fetchone()) == ("manual", 1)
    db.close()
    # Die Oberfläche bekommt den Hinweis "günstiger geworden"
    client.post("/api/auth/login", json={"username": "a"})
    assert client.get("/api/wishlists/me").json()["totals"]["cheaper"] == 1


def test_only_one_run_at_a_time(settings, client):
    assert checker._lock.acquire(blocking=False)
    try:
        with pytest.raises(checker.Busy):
            checker.run_check(settings.db_path, settings, http=FakeHttp({}))
    finally:
        checker._lock.release()


def test_scheduler_timing(settings, client):
    from threedino_web.scheduler import PriceScheduler
    settings.price_check_hours = 6
    s = PriceScheduler(settings)
    assert abs(s.next_run_at() - (s._started + 120)) < 1     # erster Start: nach 2 Minuten
    db = connect(settings.db_path)
    db.execute("INSERT INTO price_runs(started_at, trigger) VALUES(1000, 'auto'), (99999999999, 'item')")
    db.commit()
    db.close()
    assert s.next_run_at() == 1000 + 6 * 3600                  # einzelne Einträge zählen nicht
    settings.price_check_hours = 0
    assert s.next_run_at() is None


# ── page-scraper (Browser-Adapter) ────────────────────────────────────────────────────────────

def test_browser_row_parsing():
    from threedino_web.prices import browser
    o = browser.parse_row({"Preis": "ab 14,25 €", "Name": " Green Stuff ", "Lager": "Nur noch 2 auf Lager"})
    assert (o.price, o.currency, o.name, o.available) == (14.25, "EUR", "Green Stuff", True)
    o = browser.parse_row({"preis": "£1,299.00", "lager": "Sold out"})
    assert (o.price, o.currency, o.available) == (1299.0, "GBP", False)
    o = browser.parse_row({"price": "12.50", "waehrung": "usd"})
    assert (o.price, o.currency, o.available) == (12.5, "USD", None)
    with pytest.raises(shops.NoData):
        browser.parse_row({"name": "ohne Preis"})


def test_browser_config_takes_precedence(settings, tmp_path):
    from threedino_web.prices import browser
    cfgs = tmp_path / "shop-configs"
    cfgs.mkdir()
    (cfgs / "greenstuffworld.com.json").write_text('{"rowSelector": "body", "fields": []}')
    fake = tmp_path / "page-scraper"
    fake.mkdir()
    (fake / "scraper.js").write_text("// Platzhalter")
    settings.shop_config_dir = str(cfgs)
    settings.page_scraper_dir = str(fake)
    url = "https://www.greenstuffworld.com/de/artikel.html"
    assert browser.config_for(url, settings).name == "greenstuffworld.com.json"
    if browser.available(settings):   # nur wenn node installiert ist
        assert shops.pick_adapter(url, settings) == "browser"
    assert shops.pick_adapter("https://www.etsy.com/listing/1", settings) == "skip"
    settings.page_scraper_dir = str(tmp_path / "fehlt")
    assert shops.pick_adapter(url, settings) == "skip"
