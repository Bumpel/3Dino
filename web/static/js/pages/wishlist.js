// Wunschliste eines Mitglieds (#/wishlist/me oder #/wishlist/<id>). Die eigene Liste kann man bearbeiten,
// die der anderen nur ansehen.

import { api } from '../api.js';
import { $, ago, dialog, confirmDialog, esc, fmtDate, fmtDateTime, fmtMoney, formData, options, showError, toast } from '../ui.js';
import { CAT_LABEL, CURRENCIES, STOCK, STOCK_CLASS, WISH_CATEGORIES } from '../labels.js';

const filters = { q: '', category: '', faction: '', shop: '', status: 'open', changes: false, sort: 'category' };
const SORTS = [['category', 'Nach Kategorie'], ['added', 'Neueste zuerst'], ['price', 'Preis absteigend'], ['price_asc', 'Preis aufsteigend'],
  ['name', 'Name'], ['shop', 'Shop'], ['change', 'Preisänderung']];

export async function render(view, [who]) {
  let data, pollTimer = null;
  const reload = async () => { data = await api.get(`/api/wishlists/${who}`); draw(); };

  const draw = () => {
    const mine = data.is_mine, t = data.totals, items = data.items;
    const values = k => [...new Set(items.map(i => i[k]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
    view.innerHTML = `<div class="page-head"><div><h1>${mine ? 'Meine Wunschliste' : `Wunschliste von ${esc(data.owner.display_name)}`}</h1>
        <p class="dim small" id="checkinfo"></p></div>
        ${mine ? `<div class="row"><button class="primary" id="add">+ Wunsch hinzufügen</button><button id="check">Preise jetzt prüfen</button>
          <button id="imp">Importieren</button><a class="btn" href="/api/wishlist/export">Exportieren</a></div>` : ''}</div>
      <div class="tiles">
        <div class="tile"><b>${t.open}</b><span>offene Wünsche</span></div>
        <div class="tile"><b>${fmtMoney(t.sum)}</b><span>Summe offen${t.unknown ? `, ${t.unknown} ohne Preis` : ''}</span></div>
        <div class="tile"><b>${fmtMoney(t.sum_available)}</b><span>davon lieferbar</span></div>
        <div class="tile"><b class="${t.cheaper ? 'chg down' : ''}">${t.cheaper}</b><span>günstiger geworden</span></div>
        <div class="tile"><b>${t.bought}</b><span>gekauft</span></div>
      </div>
      <div class="toolbar">
        <input type="search" id="q" placeholder="Suchen…" value="${esc(filters.q)}">
        <select id="category" aria-label="Kategorie">${options([['', 'Alle Kategorien'], ...WISH_CATEGORIES], filters.category)}</select>
        <select id="faction" aria-label="Fraktion">${options([['', 'Alle Fraktionen'], ...values('faction').map(v => [v, v])], filters.faction)}</select>
        <select id="shop" aria-label="Shop">${options([['', 'Alle Shops'], ...values('shop').map(v => [v, v])], filters.shop)}</select>
        <select id="status" aria-label="Status">${options([['open', 'Offen'], ['bought', 'Gekauft'], ['all', 'Alle']], filters.status)}</select>
        <select id="sort" aria-label="Sortierung">${options(SORTS, filters.sort)}</select>
        <label class="check"><input type="checkbox" id="changes" ${filters.changes ? 'checked' : ''}> nur Preisänderungen</label>
      </div>
      <div id="list"></div>
      ${t.shops.length ? `<section class="shops panel"><h2>Summen je Shop</h2><table><thead><tr><th>Shop</th><th class="num">Wünsche</th><th class="num">Summe</th></tr></thead>
        <tbody>${t.shops.map(s => `<tr><td>${esc(s.shop)}</td><td class="num">${s.count}${s.unknown ? ` <span class="dim small">(${s.unknown} ohne Preis)</span>` : ''}</td>
        <td class="num">${fmtMoney(s.sum)}</td></tr>`).join('')}</tbody></table>
        <p class="dim small">Preise ohne Versand. Fremdwährungen sind mit dem Tageskurs der EZB umgerechnet (≈), der Shop kann leicht anders rechnen.</p></section>` : ''}`;

    for (const k of ['category', 'faction', 'shop', 'status', 'sort']) $('#' + k, view).onchange = e => { filters[k] = e.target.value; drawList(); };
    $('#changes', view).onchange = e => { filters.changes = e.target.checked; drawList(); };
    $('#q', view).oninput = e => { filters.q = e.target.value; drawList(); };
    if (mine) {
      $('#add', view).onclick = () => editDialog(null, reload);
      $('#check', view).onclick = () => api.post('/api/wishlist/check').then(() => { toast('Preisprüfung gestartet'); poll(); }).catch(showError);
      $('#imp', view).onclick = () => importDialog(reload);
    }
    drawList();
    drawStatus();
  };

  const drawList = () => {
    const mine = data.is_mine;
    const q = filters.q.toLowerCase().trim();
    let list = data.items.filter(i =>
      (filters.status === 'all' || (filters.status === 'bought') === i.bought) &&
      (!filters.category || i.category === filters.category) &&
      (!filters.faction || i.faction === filters.faction) &&
      (!filters.shop || i.shop === filters.shop) &&
      (!filters.changes || (i.previous_price != null && i.previous_price !== i.price)) &&
      (!q || [i.name, i.shop, i.faction, i.note, i.description].some(v => (v || '').toLowerCase().includes(q))));
    const catOrder = Object.fromEntries(WISH_CATEGORIES.map(([k], n) => [k, n]));
    const by = {
      category: (a, b) => catOrder[a.category] - catOrder[b.category] || a.name.localeCompare(b.name, 'de'),
      added: (a, b) => (b.added_at || '').localeCompare(a.added_at || '') || b.id - a.id,
      price: (a, b) => (b.price_eur ?? -1) - (a.price_eur ?? -1),
      price_asc: (a, b) => (a.price_eur ?? 1e9) - (b.price_eur ?? 1e9),
      name: (a, b) => a.name.localeCompare(b.name, 'de'),
      shop: (a, b) => (a.shop || '').localeCompare(b.shop || '', 'de') || a.name.localeCompare(b.name, 'de'),
      change: (a, b) => (b.price_changed_at || 0) - (a.price_changed_at || 0),
    }[filters.sort];
    list = list.sort(by);
    const el = $('#list', view);
    if (!list.length) {
      el.innerHTML = `<div class="empty">${data.items.length ? 'Keine Einträge für diese Filter.' : mine
        ? 'Noch keine Wünsche. Füge einen hinzu oder importiere deine bisherige wunschliste.json.' : 'Diese Wunschliste ist leer.'}</div>`;
      return;
    }
    let lastCat = null;
    el.innerHTML = '<div class="wl">' + list.map(i => {
      const head = filters.sort === 'category' && i.category !== lastCat ? `<h2 style="margin-top:${lastCat ? 14 : 0}px">${esc(CAT_LABEL[i.category])}</h2>` : '';
      lastCat = i.category;
      return head + row(i, mine);
    }).join('') + '</div>';
    el.onclick = async e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const it = data.items.find(x => x.id === +b.dataset.id);
      const act = b.dataset.act;
      if (act === 'bought') return api.patch(`/api/wishlist/items/${it.id}`, { bought: b.checked }).then(reload).catch(showError);
      if (act === 'edit') return editDialog(it, reload);
      if (act === 'history') return historyDialog(it);
      if (act === 'check') {
        b.disabled = true;
        b.textContent = 'Prüft…';
        return api.post(`/api/wishlist/items/${it.id}/check`).then(r => { toast(r.log.join(' ') || 'Geprüft'); reload(); })
          .catch(err => { showError(err); b.disabled = false; b.textContent = 'Prüfen'; });
      }
      if (act === 'del' && await confirmDialog(`„${it.name}“ von der Wunschliste löschen?`, 'Löschen', true))
        api.del(`/api/wishlist/items/${it.id}`).then(reload).catch(showError);
    };
  };

  // Zeigt, wann zuletzt geprüft wurde, und läuft mit, solange eine Prüfung läuft.
  const drawStatus = async () => {
    const s = await api.get('/api/prices/status').catch(() => null);
    const el = $('#checkinfo', view);
    if (!s || !el) return;
    if (s.running) {
      el.textContent = `Preisprüfung läuft… ${s.done} von ${s.total} Adressen`;
      if (!pollTimer) poll();
      return;
    }
    const parts = [];
    parts.push(s.last_run ? `Zuletzt alle Preise geprüft ${ago(s.last_run.finished_at)}` : 'Preise wurden noch nicht automatisch geprüft');
    if (s.next_run_at) parts.push(`nächste Prüfung ${ago(s.next_run_at)}`);
    else if (!s.interval_hours) parts.push('automatische Prüfung ist aus');
    el.textContent = parts.join(' · ');
  };
  const poll = () => {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(async () => {
      const s = await api.get('/api/prices/status').catch(() => null);
      if (s?.running) { $('#checkinfo', view).textContent = `Preisprüfung läuft… ${s.done} von ${s.total} Adressen`; poll(); }
      else { pollTimer = null; await reload(); toast('Preisprüfung fertig'); }
    }, 1500);
  };

  await reload();
  return () => clearTimeout(pollTimer);
}

function priceHtml(i) {
  if (i.category === 'links') return '';
  const p = i.price == null ? '<span class="p dim">Preis unbekannt</span>' : `<span class="p">${fmtMoney(i.price, i.currency)}</span>`;
  const cmp = i.compare_price && i.price != null && i.compare_price > i.price ? `<s>${fmtMoney(i.compare_price, i.currency)}</s>` : '';
  const eur = i.currency !== 'EUR' && i.price_eur != null ? `<span class="eur">≈ ${fmtMoney(i.price_eur)}</span>` : '';
  let chg = '';
  if (i.previous_price != null && i.price != null && i.previous_price !== i.price) {
    const down = i.price < i.previous_price;
    chg = `<span class="eur chg ${down ? 'down' : 'up'}" title="vorher ${fmtMoney(i.previous_price, i.currency)}">${down ? '▼' : '▲'} ${fmtMoney(Math.abs(i.price - i.previous_price), i.currency)}
      ${down ? 'günstiger' : 'teurer'} seit ${fmtDate(i.price_changed_at)}</span>`;
  }
  return cmp + p + eur + chg;
}

function row(i, mine) {
  const stock = i.category === 'links' ? '' : `<span class="pill ${STOCK_CLASS[i.stock]}">${esc(i.availability || STOCK.find(s => s[0] === i.stock)[1])}</span>`;
  const status = i.check_status === 'error' ? `<span class="pill bad" title="${esc(i.check_message)}">Prüfung fehlgeschlagen</span>`
    : i.check_status === 'skipped' ? `<span class="dim" title="${esc(i.check_message)}">nicht automatisch prüfbar</span>`
      : i.checked_at ? `geprüft ${ago(i.checked_at)}` : '';
  const name = i.url ? `<a class="nm" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${esc(i.name)}</a>` : `<span class="nm">${esc(i.name)}</span>`;
  return `<div class="wi ${i.bought ? 'bought' : ''}">
    <div>${mine ? `<input type="checkbox" data-act="bought" data-id="${i.id}" ${i.bought ? 'checked' : ''} title="Gekauft" aria-label="Gekauft">` : i.bought ? '✓' : ''}</div>
    <div>${name}
      <div class="meta"><span class="dim small">${esc(i.shop || '')}</span>${i.faction ? `<span class="pill">${esc(i.faction)}</span>` : ''}${stock}</div>
      ${i.description ? `<div class="txt">${esc(i.description)}</div>` : ''}${i.note ? `<div class="txt">Notiz: ${esc(i.note)}</div>` : ''}</div>
    <div class="price">${priceHtml(i)}</div>
    <div><div class="acts">${mine ? `<button class="small" data-act="edit" data-id="${i.id}">Bearbeiten</button>
      ${i.auto_check && !i.bought ? `<button class="small" data-act="check" data-id="${i.id}">Prüfen</button>` : ''}` : ''}
      <button class="small ghost" data-act="history" data-id="${i.id}" title="Preisverlauf">Verlauf</button>
      ${mine ? `<button class="small ghost danger" data-act="del" data-id="${i.id}" aria-label="Löschen" title="Löschen">✕</button>` : ''}</div>
      <div class="chk">${status}</div></div></div>`;
}

function editDialog(it, done) {
  const v = it || { currency: 'EUR', category: 'other', stock: 'unknown' };
  const d = dialog(`<form><h2>${it ? 'Wunsch bearbeiten' : 'Wunsch hinzufügen'}</h2>
    <label class="field"><span>Link zum Produkt</span><div class="row" style="flex-wrap:nowrap"><input name="url" type="url" value="${esc(v.url)}" placeholder="https://…">
      <button type="button" id="lookup" title="Name, Preis und Lagerstand aus dem Shop holen">Daten holen</button></div></label>
    <p class="dim small" id="lkmsg"></p>
    <label class="field"><span>Name *</span><input name="name" required maxlength="300" value="${esc(v.name)}"></label>
    <div class="grid2">
      <label class="field"><span>Shop</span><input name="shop" maxlength="120" value="${esc(v.shop)}"></label>
      <label class="field"><span>Fraktion</span><input name="faction" maxlength="120" value="${esc(v.faction)}"></label>
      <label class="field"><span>Preis</span><input name="price" inputmode="decimal" value="${v.price ?? ''}" placeholder="z. B. 12,79"></label>
      <label class="field"><span>Währung</span><select name="currency">${options(CURRENCIES.map(c => [c, c]), v.currency)}</select></label>
      <label class="field"><span>Kategorie</span><select name="category">${options(WISH_CATEGORIES, v.category)}</select></label>
      <label class="field"><span>Lagerstand</span><select name="stock">${options(STOCK, v.stock)}</select></label>
    </div>
    <label class="field"><span>Verfügbarkeit (Text)</span><input name="availability" maxlength="300" value="${esc(v.availability)}" placeholder="z. B. Versandfertig in 3 Wochen"></label>
    <label class="field"><span>Beschreibung</span><textarea name="description" maxlength="2000">${esc(v.description)}</textarea></label>
    <label class="field"><span>Notiz</span><input name="note" maxlength="1000" value="${esc(v.note)}"></label>
    <div class="actions"><button type="button" data-close>Abbrechen</button><button class="primary">Speichern</button></div></form>`);
  const f = d.querySelector('form');
  d.querySelector('#lookup').onclick = async () => {
    const url = f.url.value.trim();
    if (!url) return;
    const msg = d.querySelector('#lkmsg');
    msg.textContent = 'Frage den Shop…';
    try {
      const r = await api.post('/api/wishlist/lookup', { url });
      if (!f.shop.value && r.shop) f.shop.value = r.shop;
      if (!r.ok) { msg.textContent = r.message; return; }
      if (r.name && !f.name.value) f.name.value = r.name;
      if (r.price != null) f.price.value = r.price;
      if (r.currency) f.currency.value = r.currency;
      if (r.stock) f.stock.value = r.stock;
      msg.textContent = `Gefunden: ${r.name || ''} ${r.price != null ? fmtMoney(r.price, r.currency || 'EUR') : ''}`;
    } catch (err) { msg.textContent = err.message; }
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const body = formData(f);
    try {
      if (it) await api.patch(`/api/wishlist/items/${it.id}`, body);
      else await api.post('/api/wishlist/items', body);
      d.close();
      toast('Gespeichert');
      done();
    } catch (err) { showError(err); }
  };
}

async function historyDialog(it) {
  const h = await api.get(`/api/wishlist/items/${it.id}/history`);
  dialog(`<div class="dlg"><h2>Preisverlauf</h2><p class="dim">${esc(it.name)}</p>
    ${h.length ? `<table class="tbl"><thead><tr><th>Datum</th><th class="num">Preis</th><th>Lager</th></tr></thead><tbody>
      ${h.slice().reverse().map(r => `<tr><td>${fmtDateTime(r.checked_at)}</td><td class="num">${fmtMoney(r.price, r.currency || 'EUR')}</td>
      <td>${esc(STOCK.find(s => s[0] === r.stock)?.[1] || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="dim">Noch keine Einträge.</p>'}
    <div class="actions"><button data-close>Schließen</button></div></div>`);
}

function importDialog(done) {
  const d = dialog(`<form><h2>Wunschliste importieren</h2>
    <p class="dim small">JSON-Datei im Format der bisherigen <code>wunschliste.json</code> (oder ein Export von hier).
    Einträge mit gleicher <code>id</code> werden aktualisiert, nicht doppelt angelegt.</p>
    <input type="file" name="file" accept=".json,application/json" required>
    <label class="check"><input type="checkbox" name="replace"> Meine bisherige Liste vorher leeren</label>
    <div class="actions"><button type="button" data-close>Abbrechen</button><button class="primary">Importieren</button></div></form>`);
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target.file.files[0];
    try {
      const items = JSON.parse(await f.text());
      const r = await api.post('/api/wishlist/import', { items, replace: e.target.replace.checked });
      d.close();
      toast(`Importiert: ${r.added} neu, ${r.updated} aktualisiert${r.errors.length ? `, ${r.errors.length} Fehler` : ''}`, 6000);
      if (r.errors.length) console.warn(r.errors);
      done();
    } catch (err) { showError(err instanceof SyntaxError ? new Error('Die Datei ist kein gültiges JSON.') : err); }
  };
}
