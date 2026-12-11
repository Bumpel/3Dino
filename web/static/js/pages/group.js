// Die Gruppe: alle Mitglieder mit Links zu ihren Modellen und Wunschlisten.

import { api } from '../api.js';
import { esc } from '../ui.js';

export async function render(view, params, ctx) {
  const members = await api.get('/api/users');
  view.innerHTML = `<div class="page-head"><div><h1>Gruppe</h1><p class="dim">${members.length} Mitglieder</p></div></div>
    <div class="members">${members.map(m => `<div class="panel member">
      <div class="name">${esc(m.display_name)}${m.id === ctx.me.id ? ' <span class="pill accent">du</span>' : ''}${m.role === 'admin' ? ' <span class="pill">Admin</span>' : ''}</div>
      <div class="dim small">@${esc(m.username)}</div>
      <div class="row"><a class="btn small" href="#/models?owner=${m.id}">${m.models} ${m.models === 1 ? 'Modell' : 'Modelle'}</a>
        <a class="btn small" href="#/wishlist/${m.id === ctx.me.id ? 'me' : m.id}">${m.wishes} ${m.wishes === 1 ? 'Wunsch' : 'Wünsche'}</a></div>
    </div>`).join('')}</div>`;
}
