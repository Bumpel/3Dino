// Übersicht aller Modelle der Gruppe mit Suche und Filtern. Filter stehen in der Adresse (#/models?q=...),
// damit man eine gefilterte Ansicht als Link teilen kann.

import { api } from '../api.js';
import { $, esc, options } from '../ui.js';

const PAGE = 60;

export function thumbUrl(m) {
  if (m.thumbnail) return `/api/models/${m.id}/thumbnail/${encodeURIComponent(m.thumbnail)}`;
  if (m.first_image) return `/api/files/${m.first_image}/view`;
  return null;
}

function card(m) {
  const src = thumbUrl(m);
  const sub = [m.faction, m.category, m.owner_name].filter(Boolean).join(' · ');
  return `<a class="card" href="#/models/${m.id}">
    ${src ? `<img loading="lazy" src="${src}" alt="">` : '<div class="noimg">Noch kein Vorschaubild</div>'}
    ${m.parts > 1 ? `<span class="badge">${m.parts} Teile</span>` : ''}
    <div class="t" title="${esc(m.title)}">${esc(m.title)}</div><div class="s">${esc(sub)}</div></a>`;
}

export async function render(view, params, ctx, query) {
  const q = Object.fromEntries(query.entries());
  q.sort ||= 'new';
  const facets = await api.get('/api/models/facets');
  const opt = (list, label) => [['', label], ...list.map(f => [f.v, `${f.v === '(none)' ? 'Ohne Angabe' : f.label || f.v} (${f.n})`])];
  view.innerHTML = `<div class="page-head"><div><h1>Modelle</h1><p class="dim" id="count"></p></div>
      <a class="btn primary" href="#/upload">+ Modell hochladen</a></div>
    <div class="toolbar">
      <input type="search" id="q" placeholder="Suchen: Name, Fraktion, Tag, Dateiname…" value="${esc(q.q || '')}">
      <select id="faction" aria-label="Fraktion">${options(opt(facets.faction, 'Alle Fraktionen'), q.faction)}</select>
      <select id="category" aria-label="Kategorie">${options(opt(facets.category, 'Alle Kategorien'), q.category)}</select>
      <select id="owner" aria-label="Hochgeladen von">${options(opt(facets.owner, 'Von allen'), q.owner)}</select>
      <select id="sort" aria-label="Sortierung">${options([['new', 'Neueste zuerst'], ['old', 'Älteste zuerst'], ['name', 'Name'], ['updated', 'Zuletzt geändert']], q.sort)}</select>
    </div>
    <div class="cards" id="cards"></div><div class="more"><button id="more" hidden>Mehr laden</button></div>`;

  // Filter ändern -> Adresse ändern -> app.js zeigt die Seite neu (so funktioniert auch "Zurück" im Browser)
  const apply = () => {
    const p = new URLSearchParams();
    for (const k of ['q', 'faction', 'category', 'owner', 'sort']) {
      const v = $('#' + k, view).value.trim();
      if (v && !(k === 'sort' && v === 'new')) p.set(k, v);
    }
    location.hash = '#/models' + (p.toString() ? '?' + p : '');
  };
  let t;
  $('#q', view).oninput = () => { clearTimeout(t); t = setTimeout(apply, 350); };
  for (const k of ['faction', 'category', 'owner', 'sort']) $('#' + k, view).onchange = apply;
  if (q.q) { const i = $('#q', view); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }

  let offset = 0;
  const load = async () => {
    const p = new URLSearchParams({ ...q, limit: PAGE, offset });
    const res = await api.get('/api/models?' + p);
    $('#cards', view).insertAdjacentHTML('beforeend', res.items.map(card).join(''));
    offset += res.items.length;
    $('#count', view).textContent = `${res.total} ${res.total === 1 ? 'Modell' : 'Modelle'}` +
      (facets.total !== res.total ? ` von ${facets.total}` : '');
    $('#more', view).hidden = offset >= res.total;
    if (!res.total) $('#cards', view).innerHTML = facets.total
      ? '<div class="empty">Nichts gefunden. Andere Suchbegriffe oder Filter probieren.</div>'
      : '<div class="empty">Noch keine Modelle. <a href="#/upload">Lade das erste hoch.</a></div>';
  };
  $('#more', view).onclick = load;
  await load();
}
