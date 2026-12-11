# Shop-Auswahlen für den page-scraper

Hier liegen Auswahl-Dateien von [page-scraper](https://github.com/Bumpel/page-scraper), eine pro Shop.
Der Dateiname ist der Host des Shops, z. B. `greenstuffworld.com.json`. Subdomains zählen mit
(`de.example.com` nutzt `example.com.json`).

Felder in der Auswahl (Groß-/Kleinschreibung egal):

| Feld | Pflicht | Inhalt |
|---|---|---|
| `preis` (oder `price`) | ja | Preistext, z. B. „14,25 €“. Das Währungssymbol wird erkannt. |
| `name` | nein | Produktname, für „Daten holen“ beim Hinzufügen |
| `lager` (oder `stock`) | nein | Text wie „Auf Lager“ oder „Ausverkauft“ |
| `waehrung` (oder `currency`) | nein | z. B. „EUR“, falls kein Symbol im Preis steht |

Anleitung: [docs/07-wunschliste-und-preise.md](../../docs/07-wunschliste-und-preise.md#shops-mit-bot-schutz-page-scraper)
