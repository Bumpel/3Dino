// Pages for the hobby side: print log, paint recipes, army roster, wishlist and the squad builder.
let h = null;
const $ = s => document.querySelector(s);
export const initHobby = helpers => { h = helpers; };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);   // local date

export async function showLog(view) {
  const log = await h.api('/api/log');
  const open = log.filter(r => r.result === 'failed' && !r.fixed);
  view.innerHTML = `
    ${open.length ? `<div class="flagnote"><b>${open.length} failed part${open.length === 1 ? '' : 's'} to reprint.</b> <button class="link" id="reprintall">Add all to print list</button></div>` : ''}
    ${log.length ? `<table class="army logt"><thead><tr><th>Date</th><th>Model</th><th>Result</th><th>Resin</th><th>Settings</th><th>Note</th><th></th></tr></thead><tbody>
    ${log.map(r => `<tr><td>${h.esc(r.date)}</td><td>${r.model_id ? `<button class="link" data-model="${r.model_id}">${h.esc(r.name)}</button>` : h.esc(r.name)}<br><small>${h.esc(r.kit || '')}</small></td>
      <td>${r.result === 'failed' ? (r.fixed ? 'Failed, reprinted' : '<b class="bad">Failed</b>') : 'Printed'}</td><td>${h.esc(r.resin || '')}</td><td>${h.esc(r.settings || '')}</td><td>${h.esc(r.note || '')}</td>
      <td><button class="ghost" data-logdel="${r.id}" aria-label="Delete entry">✕</button></td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">No prints logged yet. Use "Log this print" on a model page or in the print list.</div>'}`;
  const all = $('#reprintall');
  if (all) all.onclick = () => { h.addToCart(open.map(r => r.model_id).filter(Boolean)); all.textContent = 'Added'; };
  view.querySelectorAll('[data-logdel]').forEach(b => b.onclick = async () => { await h.post('/api/log/delete', { id: +b.dataset.logdel }); showLog(view); });
}

/** Small form shared by the model page and the print list. */
export function logForm(ids, done) {
  const box = document.createElement('form');
  box.className = 'editgrid';
  box.innerHTML = `<label>Date<input name="date" type="date" value="${today()}"></label>
    <label>Result<select name="result"><option value="ok">Printed fine</option><option value="failed">Failed</option></select></label>
    <label>Resin<input name="resin" placeholder="Reuses your last entry" list="lastresin"></label>
    <label>Settings<input name="settings" placeholder="For example 2.2 s, 40 s bottom, 0.05 mm"></label>
    <label>Note<input name="note"></label><button type="submit">Save to print log</button>`;
  try { box.resin.value = localStorage.getItem('lastresin') || ''; box.settings.value = localStorage.getItem('lastsettings') || ''; } catch { }
  box.onsubmit = async e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(box));
    try { localStorage.setItem('lastresin', d.resin); localStorage.setItem('lastsettings', d.settings); } catch { }
    await h.post('/api/log', { ids, ...d });
    done(d);
  };
  return box;
}

export async function showPaint(view, edit = null) {
  const rs = await h.api('/api/recipes');
  const r = edit ? rs.find(x => x.id === edit) || {} : null;
  view.innerHTML = `<div class="actions"><button class="primary" id="newrec">New recipe</button></div>
    ${r ? `<form id="recform" class="editgrid recform">
      <label>Name<input name="name" value="${h.esc(r.name || '')}" required placeholder="Night Lords midnight blue"></label>
      <label>Faction (shows this on all its models)<select name="faction"><option value="">None</option>${(h.facets()?.faction || []).filter(f => f.v !== '(none)').map(f => `<option ${f.v === r.faction ? 'selected' : ''}>${h.esc(f.v)}</option>`).join('')}</select></label>
      <label>Paints<textarea name="paints" rows="3">${h.esc(r.paints || '')}</textarea></label>
      <label>Steps<textarea name="steps" rows="6">${h.esc(r.steps || '')}</textarea></label>
      <div class="actions"><button type="submit" class="primary">Save recipe</button>${r.id ? `<button type="button" id="recdel" class="ghost">Delete</button>` : ''}</div></form>` : ''}
    ${rs.length ? `<div class="recgrid">${rs.map(x => `<div class="rec"><h3>${h.esc(x.name)}</h3><div class="meta">${h.esc(x.faction || 'Any faction')} · ${x.models} linked models</div>
      <p class="pre">${h.esc(x.paints || '')}</p><p class="pre">${h.esc(x.steps || '')}</p><button data-recedit="${x.id}">Edit</button></div>`).join('')}</div>` : (r ? '' : '<div class="empty">No recipes yet. Save your schemes here, then link them to models or a whole faction.</div>')}`;
  $('#newrec').onclick = () => showPaint(view, -1);
  view.querySelectorAll('[data-recedit]').forEach(b => b.onclick = () => showPaint(view, +b.dataset.recedit));
  const f = $('#recform');
  if (f) f.onsubmit = async e => { e.preventDefault(); await h.post('/api/recipe', { id: r.id, ...Object.fromEntries(new FormData(f)) }); showPaint(view); };
  const del = $('#recdel');
  if (del) del.onclick = async () => { if (confirm('Delete this recipe?')) { await h.post('/api/recipe/delete', { id: r.id }); showPaint(view); } };
}

export async function showRoster(view) {
  const { rosters, roles } = await h.api('/api/rosters');
  const unitRow = (u, i) => `<tr data-i="${i}"><td><select class="urole">${roles.map(x => `<option ${x === u.role ? 'selected' : ''}>${x}</option>`).join('')}</select></td>
    <td><input class="uname" value="${h.esc(u.name)}" placeholder="Unit, for example Raptors"></td><td><input class="uwant" type="number" min="0" value="${u.want || 0}"></td>
    <td>${u.name ? `${u.have || 0}${u.painted ? ` (${u.painted} painted)` : ''}` : ''}</td>
    <td>${!u.name ? '' : u.kits ? `<button class="link" data-find="${h.esc(u.name)}">${u.kits} kit${u.kits === 1 ? '' : 's'}</button>` : `<span class="bad">Not in library</span> <button class="link" data-wish="${h.esc(u.name)}">Add to wishlist</button>`}</td>
    <td>${(u.want || 0) > (u.have || 0) ? `${u.want - (u.have || 0)} to print` : u.name ? 'Done' : ''}</td><td><button class="ghost" data-urm aria-label="Remove unit">✕</button></td></tr>`;
  view.innerHTML = `<div class="actions"><button class="primary" id="newroster">New roster</button></div>` + (rosters.length ? rosters.map(r => `
    <section class="roster" data-rid="${r.id}"><div class="rosterhead"><input class="rname" value="${h.esc(r.name)}" aria-label="Roster name"><button class="saver">Save</button><button class="ghost delr">Delete</button></div>
    <table class="army"><thead><tr><th>Role</th><th>Unit</th><th>Want</th><th>Have</th><th>Library</th><th>Status</th><th></th></tr></thead><tbody>${r.units.map(unitRow).join('')}${unitRow({ role: 'Troops', name: '', want: 0 }, r.units.length)}</tbody></table></section>`).join('')
    : '<div class="empty">Plan your army by role here. It shows what you own, what is printed and what is missing. "Have" counts bodies and whole models you marked as printed.</div>');
  $('#newroster').onclick = async () => { await h.post('/api/roster', { name: 'My army', units: [] }); showRoster(view); };
  view.querySelectorAll('.roster').forEach(sec => {
    const id = +sec.dataset.rid;
    const save = async () => {
      const units = [...sec.querySelectorAll('tbody tr')].map(t => ({ role: t.querySelector('.urole').value, name: t.querySelector('.uname').value, want: +t.querySelector('.uwant').value }));
      await h.post('/api/roster', { id, name: sec.querySelector('.rname').value, units });
      showRoster(view);
    };
    sec.querySelector('.saver').onclick = save;
    sec.querySelector('.delr').onclick = async () => { if (confirm('Delete this roster?')) { await h.post('/api/roster/delete', { id }); showRoster(view); } };
    sec.querySelectorAll('[data-urm]').forEach(b => b.onclick = () => { b.closest('tr').remove(); save(); });
    sec.querySelectorAll('[data-find]').forEach(b => b.onclick = () => h.search(b.dataset.find));
    sec.querySelectorAll('[data-wish]').forEach(b => b.onclick = async () => { await h.post('/api/wish', { name: b.dataset.wish }); b.textContent = 'On wishlist'; });
  });
}

export async function showWishes(view) {
  const ws = await h.api('/api/wishes');
  view.innerHTML = `<form id="wishform" class="wishform"><input name="name" required placeholder="A unit you want, for example Land Raider"><input name="note" placeholder="Note (optional)"><button class="primary">Add</button></form>
    ${ws.length ? ws.map(w => `<section class="wish"><div class="rosterhead"><b>${h.esc(w.name)}</b>${w.new ? `<span class="chip warn">${w.new} new match${w.new === 1 ? '' : 'es'}</span>` : ''}<span class="meta">${h.esc(w.note || '')}</span><button class="ghost" data-wdel="${w.id}">Remove</button></div>
      ${w.kits.length ? `<div class="wishkits">${w.kits.map(k => `<button class="wk" data-kit="${k.id}">${k.cover ? `<img loading="lazy" src="/thumb/${k.cover}.webp" alt="">` : ''}<span>${h.esc(k.title)}</span></button>`).join('')}</div>` : '<p class="meta">Nothing in your library matches yet. New downloads are checked when you run Update Catalog.</p>'}</section>`).join('')
      : '<div class="empty">Add units you want but do not own. New downloads that match show up here and on the sidebar.</div>'}`;
  const f = $('#wishform');
  f.onsubmit = async e => { e.preventDefault(); await h.post('/api/wish', Object.fromEntries(new FormData(f))); showWishes(view); };
  view.querySelectorAll('[data-wdel]').forEach(b => b.onclick = async () => { await h.post('/api/wish/delete', { id: +b.dataset.wdel }); showWishes(view); });
  h.post('/api/wish/seen', {}).then(() => h.refreshBadges());
}

// ---- Squad builder
const HEAVY = /heavy|melta|plasma|flamer|lascannon|missile|autocannon|multi|gatling|minigun|volkite|launcher|combi/i;
const SLOTS = [['Legs', 'legs'], ['Torso', 'torso'], ['Head', 'head'], ['Arm', 'armR'], ['Arm', 'armL'], ['Backpack', 'backpack'], ['Shoulder pad', 'padR'], ['Shoulder pad', 'padL']];
let squad = null;

const shuffled = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

function draw(pool, used) {
  const free = pool.filter(m => !used.has(m.id));
  const list = free.length ? free : pool;
  if (!list.length) return null;
  const m = list[Math.floor(Math.random() * list.length)];
  used.add(m.id);
  return m;
}

function makeMember(i, heavy) {
  const m = { label: `${squad.name} ${String(i + 1).padStart(2, '0')}`, heavy, parts: {} };
  for (const [part, slot] of SLOTS) {
    let pool = squad.pools[part] || [];
    if (slot === 'armR' && part === 'Arm') {
      const hv = pool.filter(x => HEAVY.test(x.name));
      const pv = pool.filter(x => !HEAVY.test(x.name));
      pool = heavy && hv.length ? hv : pv.length ? pv : pool;
    }
    const got = draw(pool, squad.used[slot] ||= new Set());
    if (got) m.parts[slot] = got;
  }
  return m;
}

function renderSquad(view) {
  const box = $('#sqmembers');
  if (!box) return;
  const counts = {};
  for (const m of squad.members) for (const p of Object.values(m.parts)) counts[p.id] = (counts[p.id] || 0) + 1;
  const repeats = Object.values(counts).filter(n => n > 1).length;
  $('#sqinfo').textContent = `${squad.members.length} members · ${repeats ? `${repeats} parts are reused because the kits have too few` : 'no part is used twice'}`;
  box.innerHTML = squad.members.map((m, i) => `<div class="sqm"><div class="rosterhead"><b>${h.esc(m.label)}</b>${m.heavy ? '<span class="chip">Heavy</span>' : ''}
      <button data-reroll="${i}">Re-roll</button><button data-sqopen="${i}">Open in builder</button></div>
    <div class="sqparts">${Object.entries(m.parts).map(([s, p]) => `<button class="sqp" data-rs="${i}" data-slot="${s}" title="${h.esc(s)}: ${h.esc(p.title || p.name)}. Click to swap."><img loading="lazy" src="/thumb/${p.sha1}.webp" alt="${h.esc(s)}"></button>`).join('')}</div></div>`).join('');
  box.querySelectorAll('[data-reroll]').forEach(b => b.onclick = () => { const i = +b.dataset.reroll; squad.members[i] = makeMember(i, squad.members[i].heavy); renderSquad(view); });
  box.querySelectorAll('[data-rs]').forEach(b => b.onclick = () => {
    const m = squad.members[+b.dataset.rs], s = b.dataset.slot;
    const part = SLOTS.find(x => x[1] === s)[0];
    const got = draw(squad.pools[part] || [], squad.used[s] ||= new Set());
    if (got) { m.parts[s] = got; renderSquad(view); }
  });
  box.querySelectorAll('[data-sqopen]').forEach(b => b.onclick = () => {
    const m = squad.members[+b.dataset.sqopen];
    try { localStorage.setItem('kitbash-draft', JSON.stringify({ name: m.label, listId: null, parts: Object.entries(m.parts).map(([slot, p]) => ({ slot, id: p.id, auto: true, matrix: null })) })); } catch { }
    location.hash = '#/kitbash';
  });
}

export async function showSquad(view) {
  const kits = await h.api('/api/kits?limit=1000&sort=name');
  view.innerHTML = `<div class="sqform">
    <label>Squad name<input id="sqname" value="Squad"></label>
    <label>Members<input id="sqsize" type="number" min="1" max="30" value="10"></label>
    <label>With heavy weapons<input id="sqheavy" type="number" min="0" max="30" value="2"></label>
    <label class="sqkits">Kits to draw from<input id="sqsearch" type="search" placeholder="Search kits, for example iron warriors"></label>
    <div id="sqlist" class="sqlist"></div>
    <div class="actions"><button id="sqgo" class="primary">Build squad</button><button id="sqsave" hidden>Save squad</button><button id="sqexport" hidden>Export parts</button><button id="sqcart" hidden>Add parts to print list</button></div>
    <div id="sqstate" class="meta"></div></div>
    <div id="sqinfo" class="meta"></div><div id="sqmembers" class="sqgrid"></div>`;
  const chosen = new Set();
  const listEl = $('#sqlist');
  const renderKits = () => {
    const t = $('#sqsearch').value.trim().toLowerCase();
    const items = kits.items.filter(k => k.parts > 3 && (chosen.has(k.id) || !t || (k.title + ' ' + (k.faction || '')).toLowerCase().includes(t))).slice(0, 80);
    listEl.innerHTML = items.map(k => `<label class="check"><input type="checkbox" value="${k.id}" ${chosen.has(k.id) ? 'checked' : ''}> ${h.esc(k.title)} <small>${k.parts} parts</small></label>`).join('');
  };
  renderKits();
  $('#sqsearch').oninput = renderKits;
  listEl.onchange = e => { e.target.checked ? chosen.add(+e.target.value) : chosen.delete(+e.target.value); };
  const state = $('#sqstate');
  $('#sqgo').onclick = async () => {
    if (!chosen.size) { state.textContent = 'Tick at least one kit first.'; return; }
    const items = await h.api('/api/squad/pool?kits=' + [...chosen].join(','));
    const pools = {};
    for (const m of shuffled(items)) (pools[m.part] ||= []).push(m);
    const missing = ['Legs', 'Torso', 'Head', 'Arm'].filter(p => !pools[p]);
    squad = { name: $('#sqname').value || 'Squad', pools, used: {}, members: [] };
    const n = +$('#sqsize').value, hv = Math.min(+$('#sqheavy').value, n);
    for (let i = 0; i < n; i++) squad.members.push(makeMember(i, i >= n - hv));
    state.textContent = missing.length ? `These kits have no: ${missing.join(', ')}. Add a kit that does.` : '';
    ['#sqsave', '#sqexport', '#sqcart'].forEach(s => { $(s).hidden = false; });
    renderSquad(view);
  };
  $('#sqsave').onclick = async () => {
    await h.post('/api/list', { name: squad.name, kind: 'squad', items: squad.members.flatMap(m => Object.values(m.parts).map(p => ({ id: p.id }))), extra: { members: squad.members.map(m => ({ label: m.label, heavy: m.heavy, parts: Object.fromEntries(Object.entries(m.parts).map(([s, p]) => [s, p.id])) })) } });
    state.textContent = `Saved "${squad.name}" to My lists.`;
  };
  $('#sqcart').onclick = () => { h.addToCart([...new Set(squad.members.flatMap(m => Object.values(m.parts).map(p => p.id)))]); state.textContent = 'Added to the print list. Each part is listed once, so check quantities in your slicer.'; };
  $('#sqexport').onclick = async () => {
    const { job } = await h.post('/api/squad/export', { name: squad.name, members: squad.members.map(m => ({ label: m.label, ids: Object.values(m.parts).map(p => p.id) })) });
    for (; ;) {
      const s = await h.api('/api/export/' + job);
      state.textContent = `Exporting ${s.done} of ${s.total}…`;
      if (s.state !== 'running') {
        state.innerHTML = s.state === 'done' ? `Exported, one folder per member. <button class="link" id="sqreveal">Open folder</button>` : `Failed: ${h.esc(s.errors.join('; '))}`;
        const r = $('#sqreveal');
        if (r) r.onclick = () => h.post('/api/reveal', { folder: s.folder });
        break;
      }
      await new Promise(r => setTimeout(r, 400));
    }
  };
}
