# 7. Wunschliste und Preisprüfung

## Die Wunschliste

Jedes Mitglied hat eine Liste unter **Meine Wunschliste** (`#/wishlist/me`); die anderen findest du unter **Gruppe**.

- **Hinzufügen**: Link einfügen, **Daten holen** drücken. Name, Preis, Währung und Lagerstand werden aus dem Shop
  geholt, soweit der Shop das zulässt (`POST /api/wishlist/lookup`). Alles lässt sich danach von Hand ändern.
- **Gekauft**: Häkchen links. Gekaufte Einträge zählen nicht mehr zur Summe und werden nicht mehr geprüft.
- **Kategorie „Shops & Ressourcen“** (`links`): Lesezeichen, ohne Preis, zählen nie zur Summe.
- **Summen**: offen gesamt, davon lieferbar (alles außer „ausverkauft“) und je Shop. Fremdwährungen werden mit dem
  EZB-Tageskurs in Euro umgerechnet und mit „≈“ markiert.
- **Verlauf**: jede Preis- oder Lageränderung, höchstens ein Eintrag pro Tag ohne Änderung.
- **Filter** „nur Preisänderungen“ und Sortierung „Preisänderung“ zeigen, was sich seit dem letzten Mal bewegt hat.

### Import und Export

Format: die bisherige `wunschliste.json` (eine Liste von Objekten):

```json
{"id":"af-banner","name":"Legio Terror - Legion Banner","shop":"Archie's Forge",
 "url":"https://...","price":12.79,"cur":"EUR","note":"…","cat":"weapons","faction":"Night Lords",
 "desc":"Kurze Beschreibung","avail":"Lieferbar","stock":"in","added":"2026-11-28"}
```

- Import über die Oberfläche oder `python -m threedino_web wishlist import NAME datei.json [--replace]`
- `id` sorgt dafür, dass ein zweiter Import aktualisiert statt verdoppelt.
- Unbekannte Kategorien werden zu `other`, unbekannte Lagerstände zu `unknown`.
- Export (`/api/wishlist/export` oder `wishlist export NAME`) schreibt dasselbe Format, eine Zeile pro Eintrag,
  plus `bought`. So kannst du die Liste weiterhin auch als Datei in Git versionieren.

## Die Preisprüfung

### Wann sie läuft

| Auslöser | Wer | Was |
|---|---|---|
| automatisch alle `price_check_hours` (Standard 12) | Server | alle offenen Wünsche aller Mitglieder |
| **Alle Preise jetzt prüfen** (Verwaltung) | Admin | alle |
| **Preise jetzt prüfen** (eigene Liste) | jedes Mitglied | nur die eigene Liste |
| **Prüfen** an einem Eintrag | Besitzer | nur diesen, sofort |
| `python -m threedino_web prices check [--user NAME]` | Kommandozeile | alle bzw. eine Liste |

Es läuft immer nur eine Prüfung gleichzeitig (sonst HTTP 409 „läuft schon“). Gleiche URLs auf mehreren Listen
werden nur einmal abgefragt. Zwischen zwei Anfragen wartet der Server `price_check_delay_s` Sekunden, damit kein
Shop überlastet wird. Das Protokoll jedes Laufs steht unter **Verwaltung → Preisprüfung → Protokoll**.

### Welcher Shop wie abgefragt wird

`prices/shops.py: pick_adapter(url)` entscheidet der Reihe nach:

| Reihenfolge | Adapter | Wann | Wie |
|---|---|---|---|
| 1 | **browser** | es gibt `web/shop-configs/<host>.json` und page-scraper + Node sind da | echter Chromium über deinen page-scraper |
| 2 | skip | Host steht in `SKIP_HOSTS` oder `skip_hosts` | gar nicht (Bot-Schutz) |
| 3 | **shopify** | Host in `SHOPIFY_HOSTS`/`shopify_hosts` | `/products/<handle>.json` (Preis **und** Währung) + `.js` (Lagerstand) |
| 4 | **woocommerce** | Host in `WOO_HOSTS`/`woocommerce_hosts` | Store API `/wp-json/wc/store/v1/products?slug=…` |
| 5 | shopify? | unbekannter Shop, URL enthält `/products/` | erst Shopify versuchen, sonst HTML |
| 6 | **html** | alle anderen | strukturierte Daten aus der Seite: JSON-LD `Product/Offer`, sonst Meta-Tags `product:price:amount` |

Eingebaut sind (aus deinem `check_prices.py` übernommen):
- Shopify: Archie's Forge, Dragoon Gaming, Taschengelddieb
- WooCommerce: Deadly Print Studio
- übersprungen: Warhammer.com, Amazon, Etsy, Green Stuff World, MyMiniFactory

#### Was gegenüber `check_prices.py` neu ist

- **Währung bei Shopify**: Das alte Skript nahm den Preis aus `.js` und übernahm ihn nur bei Euro-Shops, weil UK-Shops
  Pfund liefern. Tatsächlich liefert `.js` die Preise **je nach Land und Sprache des Aufrufers** in unterschiedlichen
  Währungen, ohne die Währung mitzuschicken. `/products/<handle>.json` enthält dagegen `price_currency` direkt am Preis.
  Deshalb werden jetzt alle Shopify-Preise mit der richtigen Währung übernommen. Ein Server in Deutschland bekommt
  meist Euro, wie im Browser; ein Server woanders evtl. GBP oder USD, was dann umgerechnet angezeigt wird.
- Varianten (`?variant=…` in der URL) werden berücksichtigt; sonst zählt die günstigste.
- Streichpreise (`compare_at_price`, `regular_price`) werden gespeichert.
- Erster Preis in neuer Währung zählt nicht als „Preisänderung“.
- Bei Netzwerkfehlern oder wenn Shopify kurz HTML statt JSON liefert, gibt es einen zweiten Versuch.

### Ergebnis je Eintrag

- `check_status = ok` → Preis/Lager aktualisiert, `checked_at` gesetzt; Änderung → `previous_price` und
  `price_changed_at` (Anzeige „▼ 1,20 € günstiger seit …“), Eintrag in `price_history`
- `skipped` → „nicht automatisch prüfbar“ (der Knopf „Prüfen“ wird gar nicht erst gezeigt)
- `error` → „Prüfung fehlgeschlagen“ mit Grund im Tooltip, z. B. „Shop blockiert automatische Abfragen (HTTP 403)“

## Shops mit Bot-Schutz: page-scraper

Dein [page-scraper](https://github.com/Bumpel/page-scraper) öffnet eine Seite in einem echten Chromium (als Chrome
unter Windows, mit deutscher Sprache) und liest aus, was du einmal per Klick ausgewählt hast. Damit lassen sich
Shops abfragen, die einfache HTTP-Anfragen ablehnen. Eine Garantie ist das nicht: Manche Shops erkennen auch
automatisierte Browser. Beachte außerdem die Nutzungsbedingungen der Shops und frage nicht öfter ab als nötig.

### Einrichten

1. page-scraper **neben** den 3Dino-Ordner klonen (oder den Pfad in `page_scraper_dir` eintragen) und einrichten:
   ```bash
   git clone https://github.com/Bumpel/page-scraper.git
   cd page-scraper && npm install && npm run setup
   ```
2. Auswahl für einen Shop treffen, auf **irgendeiner Produktseite** des Shops:
   ```bash
   node scraper.js "https://www.greenstuffworld.com/de/…/4958-green-stuff….html"
   ```
   - **Zeile wählen**: den Produktbereich anklicken (der Kasten mit Name und Preis). Es sollte genau eine Zeile markiert sein.
   - **Feld wählen**: den Preis anklicken, Feld `preis` nennen, Typ „Text“.
   - optional: Produktname → `name`, Lagerhinweis („Auf Lager“, „Ausverkauft“) → `lager`, Währung → `waehrung`.
   - **Vorschau** prüfen, dann **Auswahl merken**.
3. Die gemerkte Datei `page-scraper/configs/<name>.json` nach `3Dino/web/shop-configs/<host>.json` kopieren,
   z. B. `greenstuffworld.com.json`. Die `url` darin ist egal; geprüft wird die URL des Wunsches.
4. Fertig. `pick_adapter` wählt für diesen Shop ab sofort `browser`, auch wenn er in `SKIP_HOSTS` steht.
   Testen: in der Wunschliste beim Eintrag **Prüfen** drücken, oder beim Hinzufügen **Daten holen**.

Für ein Shop-System mit vielen Shops (z. B. alle Shopware-Shops) brauchst du je Host eine Datei. Ein Symlink oder
eine Kopie reicht.

### Was genau aufgerufen wird

```bash
node <page_scraper_dir>/scraper.js <wunsch-url> --config web/shop-configs/<host>.json \
     --out <temp>/ergebnis.json --profile <data_dir>/browser-profile --wait 20 --timeout 90 --min-rows 1
```

`prices/browser.py: parse_row()` macht aus der ersten Zeile ein Angebot:
- Preis: erste Zahl im Text, deutsches und englisches Zahlenformat (`1.234,50` und `1,234.50`)
- Währung: Feld `waehrung`, sonst Symbol im Preistext (`€ £ $`), sonst Kürzel (`EUR`, `GBP` …)
- Lagerstand: Text enthält „ausverkauft / nicht verfügbar / sold out …“ → aus; „auf Lager / lieferbar / in stock …“ → da;
  sonst unbekannt (bleibt wie er war)

Der Browser braucht pro Abfrage einige Sekunden und etwas Arbeitsspeicher. Im Docker-Image der Web-App ist
Node/Chromium nicht enthalten; dafür entweder 3Dino Web direkt auf dem Server betreiben oder das Image erweitern
(siehe [10-deployment.md](10-deployment.md)).

## Eigenen Shop-Adapter schreiben

Für Shops mit offener Schnittstelle ist ein Adapter schneller und robuster als der Browser.

1. In `prices/shops.py` eine Funktion schreiben, die eine URL und den HTTP-Client bekommt und ein `Offer` zurückgibt:
   ```python
   def shopware(url: str, http: Http) -> Offer:
       page = http.get(url, accept="text/html").text
       ...                                   # Preis, Währung, Lagerstand finden
       return Offer(price=12.5, currency="EUR", available=True, name="…", source="shopware")
   ```
   Kein Preis gefunden → `raise NoData("…")`. Abgelehnt (403/429) wirft `Http.get` schon selbst `Blocked`.
2. In `pick_adapter()` eine Regel ergänzen (z. B. Host-Liste `SHOPWARE_HOSTS`) und in `fetch_offer()` aufrufen.
3. Test in `tests/test_prices.py` mit `FakeHttp` und einer gespeicherten Beispielantwort, damit der Test ohne Internet läuft.
4. Shop-Antworten ansehen geht gut im Browser: Entwicklertools → Netzwerk, oder bei Shopify einfach
   `…/products/<handle>.json` aufrufen.

Für einen einzelnen weiteren Shopify- oder WooCommerce-Shop reicht ein Eintrag in `config.json`:

```json
{ "shopify_hosts": ["neuer-shop.de"], "woocommerce_hosts": ["druckerei.example"] }
```
