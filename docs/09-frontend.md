# 9. Frontend

Reines HTML, CSS und JavaScript-Module, **ohne Build-Schritt**. Eine Datei ändern, im Browser neu laden, fertig.

## Aufbau

- `static/index.html` – Gerüst mit Seitenleiste und `<div id="view">`, in das jede Seite gezeichnet wird.
  Die Importmap sagt dem Browser, dass `import … from 'three'` die Datei `/vendor/three.module.min.js` meint.
- `static/js/app.js` – Start und Router:
  1. `GET /api/auth/state` – nicht angemeldet → `pages/login.js`
  2. sonst: Menü füllen, Adresse (`location.hash`) auswerten, passende Seite laden
  3. jede 401-Antwort löst `auth-required` aus → zurück zum Login
- `static/js/pages/*.js` – eine Datei pro Seite, jede exportiert:
  ```js
  export async function render(view, params, ctx, query) {
    // view:   das <div id="view">, hier hineinzeichnen
    // params: Treffer aus dem Routen-Muster, z. B. ['42'] bei #/models/42
    // ctx:    { me: angemeldeter Benutzer, authMode }
    // query:  URLSearchParams aus der Adresse (#/models?faction=Orks)
    return () => { /* optional: aufräumen beim Verlassen, z. B. viewer.dispose() */ };
  }
  ```

## Routen

| Adresse | Seite |
|---|---|
| `#/models` (`?q=&faction=&category=&owner=&sort=`) | `models.js` – Raster aller Modelle |
| `#/models/<id>` | `model.js` – 3D-Ansicht, Dateien, Bearbeiten |
| `#/upload` | `upload.js` |
| `#/wishlist/me`, `#/wishlist/<user-id>` | `wishlist.js` |
| `#/group` | `group.js` |
| `#/admin` | `admin.js` (nur Admins) |
| `#/profile` | `profile.js` |

## Helfer (`ui.js`, `api.js`)

```js
import { api } from '../api.js';
const m = await api.get('/api/models/1');
await api.post('/api/wishlist/items', { name: 'Pinsel' });
await api.patch(`/api/wishlist/items/${id}`, { bought: true });
await api.upload('/api/models', formData, p => console.log(p));   // p = 0…1

import { esc, toast, showError, dialog, confirmDialog, fmtMoney, fmtDate, ago } from '../ui.js';
view.innerHTML = `<h1>${esc(m.title)}</h1>`;   // IMMER esc() für Daten aus der Datenbank!
api.post(...).catch(showError);                // Fehlertext des Servers als Meldung
if (await confirmDialog('Wirklich löschen?', 'Löschen', true)) …
```

`esc()` ist wichtig: Ohne könnte jemand einen Modelltitel wie `<img src=x onerror=…>` hochladen, der bei allen
anderen Skript ausführt (XSS). Die Content-Security-Policy blockt zwar eingeschleuste Skripte, aber verlass dich nicht allein darauf.

## Eine neue Seite hinzufügen

Beispiel: eine Seite „Malschemata“.

1. `static/js/pages/paint.js`:
   ```js
   import { api } from '../api.js';
   import { esc } from '../ui.js';
   export async function render(view) {
     const list = await api.get('/api/paint');
     view.innerHTML = `<div class="page-head"><h1>Malschemata</h1></div>
       <div class="stack">${list.map(p => `<div class="panel">${esc(p.name)}</div>`).join('')}</div>`;
   }
   ```
2. In `app.js` bei `ROUTES` eintragen: `[/^#\/paint$/, 'paint', () => import('./pages/paint.js')],`
3. In `index.html` einen Menüpunkt: `<a href="#/paint" data-nav="paint">Malschemata</a>`
4. Die passende API im Server anlegen (siehe [11-weiterentwickeln.md](11-weiterentwickeln.md)).

## Styles

Alles in `static/style.css`. Farben als CSS-Variablen oben (`--accent` usw.), gleich wie in der Desktop-App.
Nützliche Klassen: `panel`, `stack`, `row`, `spread`, `grid2`, `field` (Label mit Eingabe), `pill good|bad|warn`,
`tbl` (Tabelle), `tiles/tile` (Kennzahlen), `btn primary|small|ghost|danger`, `dim`, `small`, `empty`.
Unter 900 px Breite klappt das Layout auf eine Spalte um.
