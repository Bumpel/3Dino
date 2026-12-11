"""Startet die Preisprüfung regelmäßig im Hintergrund (alle `price_check_hours` Stunden).

Der Zeitplaner läuft als Thread im Webserver-Prozess. Deshalb den Server mit nur EINEM Worker starten
(Standard bei `python -m threedino_web serve`), sonst würde jeder Worker eigene Prüfungen starten.

Der Zeitpunkt der letzten automatischen Prüfung steht in der Datenbank. Ein Neustart des Servers
verschiebt den Plan also nicht und löst auch keine Prüfung sofort aus, wenn die letzte noch frisch ist.
"""
from __future__ import annotations

import threading

from .db import connect, now
from .prices import checker


class PriceScheduler:
    def __init__(self, settings):
        self.settings = settings
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._started = now()

    def start(self) -> None:
        if self.settings.price_check_hours <= 0:
            print("Automatische Preisprüfung ist ausgeschaltet (price_check_hours = 0).")
            return
        self._thread = threading.Thread(target=self._loop, name="price-scheduler", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def next_run_at(self) -> float | None:
        if self.settings.price_check_hours <= 0:
            return None
        db = connect(self.settings.db_path)
        try:
            r = db.execute("SELECT max(started_at) FROM price_runs WHERE trigger IN ('auto', 'manual', 'cli')").fetchone()
        finally:
            db.close()
        last = r[0] or 0
        # Beim allerersten Start nicht sofort loslegen, sondern 2 Minuten warten (Server soll erst hochfahren).
        if not last:
            return self._started + 120
        return last + self.settings.price_check_hours * 3600

    def _loop(self) -> None:
        self._stop.wait(30)
        while not self._stop.is_set():
            due = self.next_run_at()
            if due is not None and now() >= due:
                try:
                    checker.run_check(self.settings.db_path, self.settings, trigger="auto")
                except checker.Busy:
                    pass
                except Exception as ex:
                    print("Automatische Preisprüfung fehlgeschlagen:", ex)
            self._stop.wait(60)
