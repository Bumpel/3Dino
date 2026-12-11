// Eigenes Profil: Anzeigename, E-Mail und (sobald die Anmeldung mit Passwort gebaut ist) das Passwort.

import { api } from '../api.js';
import { esc, formData, showError, toast } from '../ui.js';

export async function render(view, params, ctx) {
  const me = await api.get('/api/users/me');
  view.innerHTML = `<div class="page-head"><div><h1>Profil</h1><p class="dim">Angemeldet als ${esc(me.username)} (${me.role === 'admin' ? 'Admin' : 'Mitglied'})</p></div></div>
    <div class="stack" style="max-width:520px">
    <form class="panel stack" id="pf"><h2>Angaben</h2>
      <label class="field"><span>Anzeigename</span><input name="display_name" value="${esc(me.display_name)}" maxlength="60"></label>
      <label class="field"><span>E-Mail (optional)</span><input name="email" type="email" value="${esc(me.email)}"></label>
      <div><button class="primary">Speichern</button></div></form>
    <form class="panel stack" id="pw"><h2>Passwort ändern</h2>
      ${ctx.authMode === 'dev' ? '<p class="dim small">Im Entwicklungsmodus gibt es noch keine Passwörter.</p>' : `
      <label class="field"><span>Bisheriges Passwort</span><input name="old_password" type="password" autocomplete="current-password"></label>`}
      <label class="field"><span>Neues Passwort</span><input name="new_password" type="password" required autocomplete="new-password"></label>
      <div><button>Passwort ändern</button></div></form></div>`;
  view.querySelector('#pf').onsubmit = async e => {
    e.preventDefault();
    try {
      const u = await api.patch('/api/users/me', formData(e.target));
      ctx.me.display_name = u.display_name;
      document.querySelector('#me .who').textContent = u.display_name;
      toast('Gespeichert');
    } catch (err) { showError(err); }
  };
  view.querySelector('#pw').onsubmit = async e => {
    e.preventDefault();
    try { await api.post('/api/auth/password', formData(e.target)); toast('Passwort geändert'); e.target.reset(); }
    catch (err) { showError(err); }
  };
}
