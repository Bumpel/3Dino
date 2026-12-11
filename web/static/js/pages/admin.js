// Verwaltung (nur Admins): Benutzer anlegen und ändern, Preisprüfung starten und Protokolle ansehen.

import { api } from '../api.js';
import { $, ago, dialog, esc, fmtDateTime, formData, options, showError, toast } from '../ui.js';
import { TRIGGER } from '../labels.js';

export async function render(view, params, ctx) {
  if (ctx.me.role !== 'admin') { view.innerHTML = '<div class="empty">Nur für Admins.</div>'; return; }
  let timer = null;

  const draw = async () => {
    const [users, runs, status] = await Promise.all([api.get('/api/admin/users'), api.get('/api/admin/price-runs'), api.get('/api/prices/status')]);
    view.innerHTML = `<div class="page-head"><div><h1>Verwaltung</h1>
      <p class="dim">Anmeldemodus: <b>${esc(ctx.authMode)}</b>${ctx.authMode === 'dev' ? ' (ohne Passwort, siehe docs/05-benutzer-und-auth.md)' : ''}</p></div></div>
    <section class="panel stack"><div class="spread"><h2>Benutzer</h2><button class="primary" id="new">+ Benutzer anlegen</button></div>
      <table class="tbl"><thead><tr><th>Name</th><th>Benutzername</th><th>E-Mail</th><th>Rolle</th><th>Status</th><th>Zuletzt angemeldet</th><th></th></tr></thead>
      <tbody>${users.map(u => `<tr data-id="${u.id}">
        <td>${esc(u.display_name)}</td><td>${esc(u.username)}</td><td>${esc(u.email || '')}</td>
        <td><select data-f="role" aria-label="Rolle">${options([['member', 'Mitglied'], ['admin', 'Admin']], u.role)}</select></td>
        <td><select data-f="is_active" aria-label="Status">${options([['true', 'aktiv'], ['false', 'deaktiviert']], String(u.is_active))}</select></td>
        <td class="dim">${u.last_login_at ? ago(u.last_login_at) : 'nie'}</td>
        <td><button class="small" data-edit="${u.id}">Bearbeiten</button></td></tr>`).join('')}</tbody></table>
      <p class="dim small">Deaktivierte Benutzer können sich nicht mehr anmelden; ihre Modelle und Wunschlisten bleiben erhalten.</p></section>
    <section class="panel stack"><div class="spread"><h2>Preisprüfung</h2><button id="checkall" ${status.running ? 'disabled' : ''}>Alle Preise jetzt prüfen</button></div>
      <p class="dim small" id="pstate">${status.running ? `Läuft… ${status.done} von ${status.total} Adressen` :
        status.interval_hours ? `Automatisch alle ${status.interval_hours} Stunden, nächste Prüfung ${ago(status.next_run_at)}.` : 'Automatische Prüfung ist ausgeschaltet (price_check_hours = 0).'}</p>
      ${runs.length ? `<table class="tbl"><thead><tr><th>Start</th><th>Art</th><th>Von</th><th class="num">geprüft</th><th class="num">geändert</th>
        <th class="num">übersprungen</th><th class="num">Fehler</th><th></th></tr></thead><tbody>${runs.map(r => `<tr>
        <td>${fmtDateTime(r.started_at)}</td><td>${esc(TRIGGER[r.trigger] || r.trigger)}</td><td>${esc(r.started_by || '')}</td>
        <td class="num">${r.checked}</td><td class="num">${r.changed}</td><td class="num">${r.skipped}</td><td class="num">${r.errors}</td>
        <td>${r.finished_at ? `<button class="small" data-log="${r.id}">Protokoll</button>` : '<span class="dim">läuft</span>'}</td></tr>`).join('')}</tbody></table>`
        : '<p class="dim">Noch keine Prüfung gelaufen.</p>'}</section>`;

    $('#new', view).onclick = () => userDialog(null, draw);
    view.querySelector('tbody').onchange = e => {
      const s = e.target.closest('select');
      const id = s.closest('tr').dataset.id;
      const val = s.dataset.f === 'is_active' ? s.value === 'true' : s.value;
      api.patch(`/api/admin/users/${id}`, { [s.dataset.f]: val }).then(() => toast('Gespeichert')).catch(err => { showError(err); draw(); });
    };
    view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => userDialog(users.find(u => u.id === +b.dataset.edit), draw));
    view.querySelectorAll('[data-log]').forEach(b => b.onclick = async () => {
      const r = await api.get(`/api/admin/price-runs/${b.dataset.log}`);
      dialog(`<div class="dlg"><h2>Protokoll vom ${fmtDateTime(r.started_at)}</h2><pre class="log">${esc(r.log || '(leer)')}</pre>
        <p class="dim small">* = geändert, ! = Fehler</p><div class="actions"><button data-close>Schließen</button></div></div>`);
    });
    $('#checkall', view).onclick = () => api.post('/api/admin/price-check').then(() => { toast('Preisprüfung gestartet'); watch(); }).catch(showError);
    if (status.running) watch();
  };

  const watch = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const s = await api.get('/api/prices/status').catch(() => null);
      if (s?.running) { const el = $('#pstate', view); if (el) el.textContent = `Läuft… ${s.done} von ${s.total} Adressen`; watch(); }
      else draw();
    }, 1500);
  };

  await draw();
  return () => clearTimeout(timer);
}

function userDialog(u, done) {
  const d = dialog(`<form><h2>${u ? 'Benutzer bearbeiten' : 'Neuen Benutzer anlegen'}</h2>
    ${u ? `<p class="dim">Benutzername: ${esc(u.username)} (lässt sich nicht ändern)</p>` :
      `<label class="field"><span>Benutzername * (3–32 Zeichen: a–z, 0–9, . _ -)</span><input name="username" required autocomplete="off"></label>`}
    <label class="field"><span>Anzeigename</span><input name="display_name" value="${esc(u?.display_name)}"></label>
    <label class="field"><span>E-Mail (optional)</span><input name="email" type="email" value="${esc(u?.email)}"></label>
    ${u ? '' : `<label class="field"><span>Rolle</span><select name="role">${options([['member', 'Mitglied'], ['admin', 'Admin']], 'member')}</select></label>`}
    <div class="actions"><button type="button" data-close>Abbrechen</button><button class="primary">Speichern</button></div></form>`);
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try {
      if (u) await api.patch(`/api/admin/users/${u.id}`, formData(e.target));
      else await api.post('/api/admin/users', formData(e.target));
      d.close();
      toast('Gespeichert');
      done();
    } catch (err) { showError(err); }
  };
}
