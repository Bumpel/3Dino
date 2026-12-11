"""Shop-Adapter: holen Preis, Währung und Lagerstand für eine Produkt-URL.

Weiterentwicklung von check_prices.py aus dem Wunschlisten-Projekt. Neu dazugekommen sind:
  * die Währung bei Shopify (aus /products/<handle>.json), damit Preise in Pfund nicht für Euro gehalten werden
  * die gewählte Variante bei Shopify (?variant=...)
  * ein allgemeiner Adapter für alle anderen Shops, der strukturierte Produktdaten (JSON-LD, Meta-Tags)
    aus der HTML-Seite liest. Viele Shopsysteme liefern sie für Google mit.
  * Shopify wird auch bei unbekannten Shops erkannt, wenn die URL /products/ enthält
  * Shops mit Bot-Schutz können über deinen page-scraper (echter Browser) abgefragt werden: browser.py

Einen neuen Shop einbauen: docs/07-wunschliste-und-preise.md, Abschnitt "Eigenen Shop-Adapter schreiben".
"""
from __future__ import annotations

import html as htmllib
import json
import re
import urllib.parse
from dataclasses import dataclass

from .http import Blocked, Http

# Shops, die sicher mit Shopify bzw. WooCommerce laufen (weitere in config.json: shopify_hosts ...)
SHOPIFY_HOSTS = {"archiesforge.co.uk", "dragoongaming.co.uk", "taschengelddieb.de"}
WOO_HOSTS = {"deadlyprintstudio.com"}
# Shops mit Bot-Schutz oder ohne lesbare Daten: werden gar nicht erst angefragt.
SKIP_HOSTS = {
    "warhammer.com": "Bot-Schutz",
    "amazon.de": "Bot-Schutz", "amazon.com": "Bot-Schutz", "amazon.co.uk": "Bot-Schutz",
    "etsy.com": "Bot-Schutz",
    "greenstuffworld.com": "Bot-Schutz",
    "myminifactory.com": "Bot-Schutz",
}


@dataclass
class Offer:
    price: float | None
    currency: str | None
    available: bool | None          # None = unbekannt
    compare: float | None = None    # Streichpreis
    name: str | None = None
    source: str = ""                # welcher Adapter die Daten geliefert hat


class Skipped(Exception):
    """Dieser Shop wird absichtlich nicht abgefragt."""


class NoData(Exception):
    """Die Seite war erreichbar, aber es ließ sich kein Preis darin finden."""


def host_of(url: str) -> str:
    return urllib.parse.urlparse(url).netloc.lower().split(":")[0].removeprefix("www.")


def _matches(host: str, hosts) -> str | None:
    """Findet den Eintrag, zu dem ein Host gehört, auch Subdomains (de.example.com -> example.com)."""
    for h in hosts:
        h = h.lower().removeprefix("www.")
        if host == h or host.endswith("." + h):
            return h
    return None


def pick_adapter(url: str, settings=None) -> str:
    """Gibt den Namen des Adapters zurück: browser, shopify, woocommerce, html oder skip."""
    host = host_of(url)
    extra = settings or type("S", (), {"shopify_hosts": [], "woocommerce_hosts": [], "skip_hosts": []})()
    if settings is not None:
        from . import browser   # hier importiert, weil browser.py selbst Teile aus dieser Datei nutzt
        if browser.config_for(url, settings) and browser.available(settings):
            return "browser"    # eine page-scraper-Auswahl für diesen Shop geht vor, auch vor "skip"
    if _matches(host, list(SKIP_HOSTS) + list(extra.skip_hosts)):
        return "skip"
    if _matches(host, SHOPIFY_HOSTS | set(extra.shopify_hosts)):
        return "shopify"
    if _matches(host, WOO_HOSTS | set(extra.woocommerce_hosts)):
        return "woocommerce"
    if "/products/" in urllib.parse.urlparse(url).path:
        return "shopify?"   # sieht nach Shopify aus: erst probieren, sonst HTML
    return "html"


def skip_reason(url: str, settings=None) -> str:
    host = host_of(url)
    h = _matches(host, list(SKIP_HOSTS) + list(getattr(settings, "skip_hosts", []) or []))
    return SKIP_HOSTS.get(h, "in skip_hosts eingetragen")


# ── Shopify ──────────────────────────────────────────────────────────────────────────────────

def shopify(url: str, http: Http, currency_cache: dict | None = None) -> Offer:
    """Preis und Währung aus /products/<handle>.json (dort stehen beide zusammen in der Grundwährung des Shops),
    Lagerstand aus /products/<handle>.js. Achtung: .js liefert Preise je nach Land des Aufrufers in einer
    anderen Währung, deshalb wird der Preis nicht von dort genommen."""
    u = urllib.parse.urlparse(url)
    base = f"{u.scheme}://{u.netloc}"
    handle = u.path.rstrip("/").split("/products/")[-1].split("/")[0]
    if not handle or "/products/" not in u.path:
        raise NoData("Keine Shopify-Produktadresse (/products/...)")
    variant_id = urllib.parse.parse_qs(u.query).get("variant", [None])[0]

    r = http.get(f"{base}/products/{handle}.json", accept="application/json")
    if not r.is_json:
        raise NoData("Shopify hat keine Produktdaten geliefert")
    p = r.json()["product"]
    variants = p.get("variants") or []
    v = next((v for v in variants if str(v.get("id")) == variant_id), None) or \
        min(variants, key=lambda v: float(v.get("price") or 0), default={})
    price = float(v["price"]) if v.get("price") not in (None, "") else None
    compare = float(v["compare_at_price"]) if v.get("compare_at_price") not in (None, "") else None
    cur = v.get("price_currency")
    if not cur:   # ältere Shops ohne Währungsangabe: Grundwährung aus /meta.json
        cache = currency_cache if currency_cache is not None else {}
        if base not in cache:
            try:
                cache[base] = http.get(f"{base}/meta.json", accept="application/json").json().get("currency")
            except Exception:
                cache[base] = None
        cur = cache[base]

    available = None
    try:
        js = http.get(f"{base}/products/{handle}.js", accept="application/json")
        if js.is_json:
            d = js.json()
            jv = next((x for x in d.get("variants", []) if str(x.get("id")) == str(v.get("id"))), None)
            available = bool((jv or d).get("available"))
    except Blocked:
        raise
    except Exception:
        pass   # ohne Lagerstand geht es auch
    return Offer(price=price, currency=cur, available=available, compare=compare if compare and price and compare > price else None,
                 name=p.get("title"), source="shopify")


# ── WooCommerce ──────────────────────────────────────────────────────────────────────────────

def woocommerce(url: str, http: Http) -> Offer:
    u = urllib.parse.urlparse(url)
    slug = u.path.strip("/").split("/")[-1]
    r = http.get(f"{u.scheme}://{u.netloc}/wp-json/wc/store/v1/products?slug={urllib.parse.quote(slug)}",
                 accept="application/json")
    res = r.json() if r.is_json else []
    if not res:
        raise NoData("WooCommerce kennt dieses Produkt nicht")
    p = res[0]
    pr = p["prices"]
    m = 10 ** int(pr.get("currency_minor_unit", 2))
    price = int(pr["price"]) / m
    regular = int(pr.get("regular_price") or 0) / m
    return Offer(price=price, currency=pr.get("currency_code"), available=bool(p.get("is_in_stock")),
                 compare=regular if regular > price else None, name=htmllib.unescape(p.get("name") or ""),
                 source="woocommerce")


# ── Allgemein: strukturierte Daten aus der HTML-Seite ─────────────────────────────────────────

LD_RE = re.compile(r"<script[^>]+application/ld\+json[^>]*>(.*?)</script>", re.S | re.I)
META_RE = re.compile(r"<meta\s+[^>]*>", re.I)
ATTR_RE = re.compile(r'([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|\'([^\']*)\')')
AVAIL = {"instock": True, "instoreonly": True, "limitedavailability": True, "onlineonly": True,
         "outofstock": False, "soldout": False, "discontinued": False,
         "preorder": None, "presale": None, "backorder": None}


def _num(v) -> float | None:
    if v is None:
        return None
    s = str(v).strip().replace(" ", "").replace(" ", "")
    if "," in s and "." in s:        # 1.234,56 oder 1,234.56
        s = s.replace(".", "").replace(",", ".") if s.rfind(",") > s.rfind(".") else s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".")
    try:
        return float(re.sub(r"[^0-9.]", "", s) or "x")
    except ValueError:
        return None


def _products(node):
    """Sucht alle Objekte vom Typ Product in einem JSON-LD-Baum (auch in @graph und Listen)."""
    if isinstance(node, list):
        for n in node:
            yield from _products(n)
    elif isinstance(node, dict):
        t = node.get("@type")
        types = t if isinstance(t, list) else [t]
        if "Product" in types or "ProductGroup" in types:
            yield node
        for k in ("@graph", "mainEntity", "itemListElement"):
            if k in node:
                yield from _products(node[k])


def _offer_from_ld(p: dict) -> Offer | None:
    offers = p.get("offers")
    variants = p.get("hasVariant")
    if not offers and isinstance(variants, list) and variants and isinstance(variants[0], dict):
        offers = variants[0].get("offers")   # ProductGroup: erste Variante
    if isinstance(offers, list):
        offers = offers[0] if offers else None
    if not isinstance(offers, dict):
        return None
    price = _num(offers.get("price") or offers.get("lowPrice"))
    if price is None and isinstance(offers.get("priceSpecification"), dict):
        price = _num(offers["priceSpecification"].get("price"))
    avail_raw = str(offers.get("availability") or "").rsplit("/", 1)[-1].lower()
    return Offer(price=price, currency=(offers.get("priceCurrency") or None), available=AVAIL.get(avail_raw),
                 name=htmllib.unescape(str(p.get("name") or "")) or None, source="json-ld")


def parse_html(page: str) -> Offer:
    for block in LD_RE.findall(page):
        try:
            data = json.loads(block.strip())
        except ValueError:
            continue
        for p in _products(data):
            o = _offer_from_ld(p)
            if o and o.price is not None:
                return o
    meta = {}
    for tag in META_RE.findall(page):
        a = {m[0].lower(): htmllib.unescape(m[2] or m[3]) for m in ATTR_RE.findall(tag)}
        key = a.get("property") or a.get("name") or a.get("itemprop")
        if key and "content" in a:
            meta.setdefault(key.lower(), a["content"])
    price = _num(meta.get("product:price:amount") or meta.get("og:price:amount") or meta.get("price"))
    if price is not None:
        cur = meta.get("product:price:currency") or meta.get("og:price:currency") or meta.get("pricecurrency")
        av = (meta.get("product:availability") or meta.get("og:availability") or "").replace(" ", "").lower()
        return Offer(price=price, currency=cur, available=AVAIL.get(av), name=meta.get("og:title"), source="meta")
    raise NoData("Kein Preis in der Seite gefunden (keine strukturierten Produktdaten)")


def html(url: str, http: Http) -> Offer:
    return parse_html(http.get(url, accept="text/html").text)


# ── Einstieg ─────────────────────────────────────────────────────────────────────────────────

def fetch_offer(url: str, http: Http, settings=None, currency_cache: dict | None = None) -> Offer:
    kind = pick_adapter(url, settings)
    if kind == "skip":
        raise Skipped(skip_reason(url, settings))
    if kind == "browser":
        from . import browser
        return browser.fetch(url, browser.config_for(url, settings), settings)
    if kind == "shopify":
        return shopify(url, http, currency_cache)
    if kind == "woocommerce":
        return woocommerce(url, http)
    if kind == "shopify?":
        try:
            return shopify(url, http, currency_cache)
        except Blocked:
            raise
        except Exception:
            pass
    return html(url, http)


__all__ = ["Offer", "Skipped", "NoData", "Blocked", "fetch_offer", "pick_adapter", "parse_html", "host_of"]
