// Anmeldeseite. Im Modus "dev" wählt man nur seinen Namen; im Modus "password" gibt es ein Formular.
// Wenn du die echte Anmeldung baust, ist das Formular unten (passwordForm) schon fertig verdrahtet.

import { api } from '../api.js';
import { esc, formData, showError } from '../ui.js';

const brand = '<div class="brand"><img src="/logo.svg" alt="" width="34" height="34">3Dino</div>';

export async function render(view, state, done) {
  if (!state.has_users && state.auth_mode === 'dev') return setupForm(view, done);
  if (state.auth_mode === 'dev') return devPicker(view, done);
  return passwordForm(view, done);
}

function setupForm(view, done) {
  view.innerHTML = `<form class="login panel">${brand}
    <h2>Erster Start</h2>
    <p class="dim">Es gibt noch keine Benutzer. Lege dich selbst als Admin an. Weitere Mitglieder fügst du danach unter „Verwaltung“ hinzu.</p>
    <label class="field"><span>Benutzername (klein, ohne Leerzeichen)</span><input name="username" required pattern="[a-z0-9][a-z0-9_.\\-]{2,31}" autocomplete="username"></label>
    <label class="field"><span>Anzeigename</span><input name="display_name" placeholder="z. B. dein Vorname"></label>
    <button class="primary">Admin anlegen und anmelden</button></form>`;
  view.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try { await api.post('/api/auth/setup', formData(e.target)); done(); } catch (err) { showError(err); }
  };
}

async function devPicker(view, done) {
  const list = await api.get('/api/auth/dev-users');
  view.innerHTML = `<div class="login panel">${brand}
    <h2>Wer bist du?</h2>
    <p class="dim small">Entwicklungsmodus: Die Anmeldung mit Passwort ist noch nicht eingebaut, deshalb reicht ein Klick auf deinen Namen.</p>
    <div class="userpick">${list.map(u => `<button data-u="${esc(u.username)}"><span>${esc(u.display_name)}</span>
      <span class="dim small">${esc(u.username)}${u.role === 'admin' ? ' · Admin' : ''}</span></button>`).join('')}</div></div>`;
  view.querySelectorAll('[data-u]').forEach(b => b.onclick = async () => {
    try { await api.post('/api/auth/login', { username: b.dataset.u }); done(); } catch (err) { showError(err); }
  });
}

function passwordForm(view, done) {
  view.innerHTML = `<form class="login panel">${brand}
    <h2>Anmelden</h2>
    <label class="field"><span>Benutzername</span><input name="username" required autocomplete="username" autofocus></label>
    <label class="field"><span>Passwort</span><input name="password" type="password" required autocomplete="current-password"></label>
    <button class="primary">Anmelden</button>
    <p class="dim small" id="err" role="alert"></p></form>`;
  view.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    try { await api.post('/api/auth/login', formData(e.target)); done(); }
    catch (err) { view.querySelector('#err').textContent = err.message; }
  };
}
