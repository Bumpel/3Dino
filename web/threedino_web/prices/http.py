"""Ein kleiner HTTP-Client für die Preisprüfung (nur Standardbibliothek).

Er ist eine eigene Klasse, damit Tests ihn durch einen Platzhalter ersetzen können, der keine echten
Anfragen schickt (siehe tests/test_prices.py).
"""
from __future__ import annotations

import gzip
import json
import urllib.error
import urllib.request
from dataclasses import dataclass

USER_AGENT = "Mozilla/5.0 (compatible; 3Dino-Preischeck)"
MAX_BYTES = 5 << 20


class Blocked(Exception):
    """Der Shop lehnt automatische Abfragen ab (z. B. HTTP 403 oder 429)."""


@dataclass
class Response:
    status: int
    content_type: str
    body: bytes

    def json(self):
        return json.loads(self.body.decode("utf-8", "replace"))

    @property
    def text(self) -> str:
        return self.body.decode("utf-8", "replace")

    @property
    def is_json(self) -> bool:
        return "json" in self.content_type or self.body.lstrip()[:1] in (b"{", b"[")


class Http:
    def __init__(self, timeout: float = 20):
        self.timeout = timeout

    def get(self, url: str, accept: str = "*/*") -> Response:
        req = urllib.request.Request(url, headers={
            "User-Agent": USER_AGENT, "Accept": accept, "Accept-Language": "de-DE,de;q=0.9,en;q=0.5",
            "Accept-Encoding": "gzip"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                body = r.read(MAX_BYTES + 1)
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return Response(r.status, r.headers.get("Content-Type", ""), body[:MAX_BYTES])
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 429, 503):
                raise Blocked(f"Shop blockiert automatische Abfragen (HTTP {e.code})") from None
            raise
