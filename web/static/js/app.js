// Einstieg der Oberfläche: Anmeldung prüfen, Menü füllen, Seiten anhand der Adresse (#/...) anzeigen.
//
// Eine neue Seite hinzufügen:
//   1. Datei js/pages/meineseite.js mit `export async function render(view, params, ctx)` anlegen
//   2. unten in ROUTES eintragen
//   3. optional einen Menüpunkt in index.html (data-nav = Name der Route)
// Mehr dazu: docs/09-frontend.md

import { api } from './api.js';
import { $, $$, esc, showError } from './ui.js';
import * as login from './pages/login.js';

const ROUTES = [
  // [Muster, Menüpunkt, Modul]
  [/^#\/models\/(\d+)$/, 'models', () => import('./pages/model.js')],
  [/^#\/models\/?(?:\?.*)?$/, 'models', () => import('./pages/models.js')],
  [/^#\/upload$/, 'upload', () => import('./pages/upload.js')],
  [/^#\/wishlist\/(me|\d+)$/, 'wishlist', () => import('./pages/wishlist.js')],
  [/^#\/group$/, 'group', () => import('./pages/group.js')],
  [/^#\/admin$/, 'admin', () => import('./pages/admin.js')],
  [/^#\/profile$/, 'profile', () => import('./pages/profile.js')],
];

export const ctx = { me: null, authMode: 'dev', cleanup: null };

async function boot() {
  const state = await api.get('/api/auth/state');
  ctx.authMode = state.auth_mode;
  $('#devbanner').hidden = state.auth_mode !== 'dev';
  if (!state.user) return showLogin(state);
  ctx.me = state.user;
  document.body.classList.remove('auth');
  renderMe();
  route();
}

function showLogin(state) {
  ctx.me = null;
  ctx.cleanup?.();
  ctx.cleanup = null;
  document.body.classList.add('auth');
  login.render($('#view'), state, () => boot());
}

function renderMe() {
  const me = ctx.me;
  $('[data-nav=admin]').hidden = me.role !== 'admin';
  $('#me').innerHTML = `<div class="who">${esc(me.display_name)}</div>
    <div class="row"><a class="btn small" href="#/profile">Profil</a><button class="small ghost" id="logout">Abmelden</button></div>`;
  $('#logout').onclick = async () => {
    await api.post('/api/auth/logout').catch(() => { });
    ctx.me = null;   // zuerst, sonst lädt der Router die nächste Seite noch als angemeldet
    location.hash = '#/models';
    boot();
  };
}

let routeToken = 0;
async function route() {
  if (!ctx.me) return;
  const hash = location.hash || '#/models';
  const hit = ROUTES.find(([re]) => re.test(hash));
  if (!hit) { location.hash = '#/models'; return; }
  const [re, nav, load] = hit;
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.nav === nav && !(nav === 'wishlist' && hash !== '#/wishlist/me')));
  ctx.cleanup?.();   // z. B. den 3D-Viewer der vorherigen Seite freigeben
  ctx.cleanup = null;
  const my = ++routeToken;
  const view = $('#view');
  view.innerHTML = '<p class="dim">Lädt…</p>';
  try {
    const mod = await load();
    if (my !== routeToken) return;
    const params = hash.match(re).slice(1);
    const query = new URLSearchParams(hash.split('?')[1] || '');
    view.innerHTML = '';
    window.scrollTo(0, 0);
    ctx.cleanup = await mod.render(view, params, ctx, query) || null;
  } catch (e) {
    if (e.status === 401) return;
    view.innerHTML = `<div class="empty">Diese Seite konnte nicht geladen werden.<br><span class="small">${esc(e.message)}</span></div>`;
  }
}

window.addEventListener('hashchange', route);
window.addEventListener('auth-required', () => { if (ctx.me) boot(); });
boot().catch(e => { $('#view').innerHTML = `<div class="empty">Der Server antwortet nicht. ${esc(e.message)}</div>`; showError(e); });
