# 5. Benutzer und Anmeldung

Zwei Begriffe, die man gern verwechselt:

- **Benutzer-System** (*wer gibt es, was darf wer*): fertig, in `users.py`.
- **Authentifizierung** (*beweist jemand, dass er dieser Benutzer ist*): der Rahmen ist fertig (Sessions, Cookie,
  Schutz aller Routen). **Die Passwortprüfung baust du selbst**, in `auth.py`.

## Das Benutzer-System

### Rollen und Rechte

| Aktion | member | admin |
|---|:-:|:-:|
| Modelle ansehen, herunterladen, hochladen | ✓ | ✓ |
| eigene Modelle bearbeiten/löschen | ✓ | ✓ |
| fremde Modelle bearbeiten/löschen | | ✓ |
| eigene Wunschliste führen, alle Wunschlisten ansehen | ✓ | ✓ |
| eigene Liste prüfen lassen | ✓ | ✓ |
| Benutzer anlegen, Rolle ändern, deaktivieren | | ✓ |
| Preisprüfung für alle starten, Protokolle sehen | | ✓ |

Regeln in `users.py`:
- Benutzernamen sind klein, 3–32 Zeichen, `a-z 0-9 . _ -`, und eindeutig (ohne Rücksicht auf Groß-/Kleinschreibung).
- Es bleibt immer mindestens ein aktiver Admin übrig.
- Deaktivieren meldet sofort ab (alle Sessions werden gelöscht). Daten des Benutzers bleiben.
- Benutzer werden nicht gelöscht, nur deaktiviert. So zeigen Modelle weiterhin, wer sie hochgeladen hat.

### Benutzer verwalten

- Oberfläche: **Verwaltung** (nur Admins), eigenes Profil unter **Profil**
- Kommandozeile: `python -m threedino_web user add|list|role|activate|deactivate|password …`
- API: siehe [08-api.md](08-api.md)

### Rechte in eigenem Code prüfen

```python
from ..auth import current_user, require_admin
from ..users import User

@router.get("/api/etwas")
def etwas(user: User = Depends(current_user)):      # jeder angemeldete Benutzer
    ...

@router.post("/api/admin/etwas")
def admin_ding(admin: User = Depends(require_admin)):  # nur Admins, sonst 403
    ...
```

`user.id`, `user.role`, `user.is_admin` stehen dann zur Verfügung. Für „gehört mir das?“ gibt es Beispiele in
`models3d.can_edit()` und `wishlist_routes._own_item()`.

## So funktioniert die Anmeldung heute

```
Browser                                      Server
  │ POST /api/auth/login {username, password}  │
  │ ─────────────────────────────────────────► │ auth.check_credentials(db, mode, username, password)
  │                                            │   mode "dev":      Benutzer gefunden und aktiv? → ok
  │                                            │   mode "password": DEIN CODE
  │                                            │ auth.create_session() → zufälliges Token (32 Byte)
  │                                            │   in DB: nur SHA-256(token) + Ablaufdatum
  │ ◄── Set-Cookie: threedino_session=<token>; HttpOnly; SameSite=Lax; (Secure)
  │                                            │
  │ GET /api/models  (Cookie automatisch dabei) │
  │ ─────────────────────────────────────────► │ Depends(current_user):
  │                                            │   Cookie → Hash → Session gültig? Benutzer aktiv?
  │                                            │   nein → 401 → die Seite zeigt den Login
```

Schon eingebaute Schutzmaßnahmen:
- **HttpOnly-Cookie**: JavaScript kommt nicht an das Token (schützt bei XSS).
- **SameSite=Lax** und Prüfung des `Origin`-Headers in `app.py`: andere Webseiten können keine ändernden
  Anfragen in deinem Namen schicken (CSRF).
- **Nur der Hash des Tokens** liegt in der Datenbank.
- **Content-Security-Policy**: nur eigene Skripte dürfen laufen.
- Alle Werte werden in der Oberfläche mit `esc()` eingesetzt (gegen XSS).

## Deine Aufgabe: Anmeldung mit Passwort

Alle Stellen sind in `web/threedino_web/auth.py` mit `TODO` markiert. Die API antwortet dort mit
**HTTP 501 „noch nicht implementiert“**, statt etwas Unsicheres zu tun. Das Login-Formular für den Modus
`password` ist in `static/js/pages/login.js` schon fertig, das Formular „Passwort ändern“ in `profile.js` auch.

### Schritt 1: Passwörter hashen – `hash_password(password) -> str`

Ein Passwort darf **nie** im Klartext gespeichert werden, und ein schneller Hash wie SHA-256 reicht nicht
(Grafikkarten probieren Milliarden pro Sekunde). Du brauchst eine **langsame Funktion mit Salt**:

- Standardbibliothek: [`hashlib.scrypt`](https://docs.python.org/3/library/hashlib.html#hashlib.scrypt)
  (z. B. `n=2**14, r=8, p=1`) oder `hashlib.pbkdf2_hmac('sha256', …, iterations=600_000)`
- oder die Bibliothek [`argon2-cffi`](https://argon2-cffi.readthedocs.io/) (Argon2id, aktuelle Empfehlung von OWASP).
  Dann `argon2-cffi` in `requirements.txt` eintragen.

Tipps:
- Pro Passwort ein neues zufälliges Salt: `secrets.token_bytes(16)`.
- Speichere Verfahren, Parameter, Salt und Hash zusammen in **einem** Text, z. B.
  `scrypt$16384$8$1$<salt-base64>$<hash-base64>`. Dann kannst du später die Parameter erhöhen,
  ohne alte Passwörter ungültig zu machen.
- Hintergrund: [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

### Schritt 2: Prüfen – `verify_password(password, stored_hash) -> bool`

- Text aus Schritt 1 zerlegen, mit denselben Parametern und demselben Salt neu hashen.
- Vergleichen mit `secrets.compare_digest(a, b)`: Ein normales `==` bricht beim ersten Unterschied ab, und an der
  Laufzeit ließe sich ablesen, wie viel stimmt.

### Schritt 3: Login – `check_credentials(...)` im Modus `password`

Der vorbereitete Ablauf steht als Kommentar im Code. Achte auf:
- Gleiche Fehlermeldung für „Benutzer gibt es nicht“ und „Passwort falsch“ (ist in der Route schon so).
- Gleiche Antwortzeit: Auch bei unbekanntem Benutzer einmal `verify_password` gegen einen Dummy-Hash laufen lassen.

### Schritt 4: Passwort setzen – `set_password(...)`

- Regeln festlegen (z. B. mindestens 10 Zeichen) und bei Verstoß `users.UserError("…")` werfen → HTTP 400.
- Nach dem Speichern alle **anderen** Sessions des Benutzers löschen (`DELETE FROM sessions WHERE user_id=? AND token_hash!=?`).
  Dafür brauchst du das aktuelle Token; überlege, ob du die Signatur erweiterst.
- Danach funktionieren: `POST /api/auth/password` (Profil-Seite) und `python -m threedino_web user password NAME`.

### Schritt 5: Wie bekommen neue Mitglieder ihr erstes Passwort?

Das musst du entscheiden. Möglichkeiten, von einfach nach komfortabel:

1. Admin setzt es per Kommandozeile (`user password NAME`) und sagt es weiter; Mitglied ändert es im Profil.
2. Admin-Oberfläche bekommt „Passwort setzen“ (neue Route `POST /api/admin/users/{id}/password` mit `require_admin`).
3. **Einladungslinks**: Admin erzeugt einen einmaligen Link mit zufälligem Token (neue Tabelle `invites` mit
   Hash, Ablaufzeit, user_id); wer ihn öffnet, setzt sein Passwort selbst. Sicherer, weil niemand das Passwort kennt.

### Schritt 6: Umschalten

```json
// web/config.json
{ "auth_mode": "password", "cookie_secure": true }
```

`cookie_secure: true` nur mit HTTPS, sonst schickt der Browser das Cookie nicht mehr. Im Modus `password` sind
`/api/auth/setup` und `/api/auth/dev-users` automatisch abgeschaltet; den ersten Admin legst du per
Kommandozeile an und gibst ihm ein Passwort.

### Schritt 7 (empfohlen): Schutz gegen Durchprobieren

Ohne Bremse kann jemand Passwörter automatisiert raten. Ideen:
- Fehlversuche je Benutzername und je IP zählen (Tabelle oder Dictionary im Speicher) und nach z. B. 5 Fehlern
  15 Minuten sperren.
- Die IP steht in `request.client.host` (hinter einem Reverse Proxy: `X-Forwarded-For`, Server mit `proxy_headers` starten).

### Tests dazu

In `web/tests/test_users_auth.py` gibt es `test_password_part_is_left_open`, der heute 501 erwartet. Wenn du fertig
bist, ersetze ihn durch eigene Tests, z. B.:

- Hash ist nicht das Passwort, zwei Hashes desselben Passworts unterscheiden sich (Salt).
- `verify_password` stimmt für das richtige und nicht für ein falsches Passwort.
- Login mit falschem Passwort → 401, mit richtigem → 200 und danach `/api/users/me` → 200.
- Deaktivierter Benutzer kann sich trotz richtigem Passwort nicht anmelden.
- Nach Passwortänderung sind andere Sessions ungültig.

Test-Einstellungen für den Modus: in `conftest.py` `load_settings(..., auth_mode="password")`.

## Weitere Ideen

- „Angemeldet bleiben“ abwählbar machen (kürzere `session_days` ohne Haken)
- Übersicht „meine aktiven Sessions“ mit Abmelden einzelner Geräte (Tabelle `sessions` hat schon `user_agent`)
- Anmeldung über Discord (OAuth), falls eure Gruppe dort ist: `check_credentials` wird dann durch einen
  OAuth-Rückruf ersetzt, `create_session` bleibt gleich.
