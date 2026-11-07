import { openViewer, closeViewer } from './viewer.js';
import { openKitbash, closeKitbash, addToKitbash } from './kitbash.js';
import { showAssembly, closeAssembly } from './assembly.js';
import { showPlanner } from './planner.js';
import { showCompare, addToCompare } from './compare.js';
import { nearest, FIGURE_PARTS } from './reference.js';
import { initHobby, showLog, logForm, showPaint, showRoster, showWishes, showSquad } from './hobby.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (u, o) => { const r = await fetch(u, o); if (!r.ok) throw new Error(await r.text()); return r.json(); };
const post = (u, b) => api(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
const mb = b => b > 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(b > 1e7 ? 0 : 1) + ' MB';
const mm = v => v == null ? '?' : v >= 100 ? Math.round(v) : v.toFixed(1);
const dims = m => m.dx == null ? '' : `${mm(m.dx)} × ${mm(m.dy)} × ${mm(m.dz)} mm`;
const noPrint = m => (m.tags || '').includes('do not print');
const oddScale = m => { const s = Math.max(m.dx ?? 50, m.dy ?? 50, m.dz ?? 50); return s > 600 || s < 1; };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } },
};

const FILTERS = [['mine', 'My collection'], ['category', 'Category'], ['faction', 'Faction'], ['scale', 'Scale'], ['part', 'Part type'], ['utype', 'Unit type'], ['era', 'Era'], ['armour', 'Armour mark'], ['base', 'Base size'], ['support', 'Supports'], ['checked', 'Model check'], ['folder', 'Source folder']];
const SORT = {
  kits: [['name', 'Name'], ['parts', 'Most parts'], ['new', 'Newest'], ['size', 'File size']],
  models: [['name', 'Name'], ['size', 'Tallest'], ['volume', 'Most resin'], ['tris', 'Most detail'], ['new', 'Newest']],
};
const PAGE = 120;
const PART_TYPES = ['Full model', 'Head', 'Torso', 'Legs', 'Arm', 'Hand', 'Shoulder pad', 'Backpack', 'Weapon', 'Shield', 'Banner', 'Wings', 'Cloth & cape', 'Base', 'Vehicle part', 'Accessory', 'Scenery'];
const state = { mode: store.get('mode', 'kits'), q: '', f: {}, sort: 'name', copies: false, offset: 0, total: 0, loading: false, facets: null };
let cart = new Set(store.get('cart', []));
let cartInfo = new Map();

// Undo for the app's own actions. The kitbash builder keeps its own history because it restores 3D parts.
const undo = { past: [], future: [], busy: false };
let cartSeen = [...cart];
const typing = el => !!el?.matches?.('textarea, [contenteditable], input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit],[type=file])');

function remember(label, back, again) {
  undo.past.push({ label, back, again });
  if (undo.past.length > 100) undo.past.shift();
  undo.future = [];
}

async function undoStep(redo) {
  if (undo.busy) return;
  const [from, to] = redo ? [undo.future, undo.past] : [undo.past, undo.future];
  const a = from.pop();
  if (!a) return toast(redo ? 'Nothing to redo' : 'Nothing to undo');
  undo.busy = true;
  try {
    await (redo ? a.again : a.back)();
    to.push(a);
    toast(`${redo ? 'Redone' : 'Undone'}: ${a.label}`);
  } catch {
    from.push(a);
    toast('That could not be undone. Is the app still running?');
  }
  undo.busy = false;
}

let toastTimer;
function toast(text) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/** Remembers a saved text edit, so that only the fields that really changed are put back. */
function rememberEdit(type, id, before, after) {
  const changed = Object.keys(after).filter(k => (before[k] ?? '') !== after[k]);
  if (!changed.length) return;
  const send = o => post('/api/edit', { type, id, fields: Object.fromEntries(changed.map(k => [k, o[k] ?? ''])) }).then(route);
  remember(`edit of ${after.title || before.title || 'details'}`, () => send(before), () => send(after));
}

function params(extra = {}) {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  for (const [k, v] of Object.entries(state.f)) if (v) p.set(k, v);
  p.set('sort', state.sort);
  if (state.copies) p.set('copies', '1');
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p;
}

function renderFilters() {
  const f = state.facets;
  $('#totals').textContent = `${f.totals.models.toLocaleString()} models in ${f.totals.kits.toLocaleString()} kits` + (f.copies_printed ? ` · ${f.copies_printed} printed` : '');
  $('#filters').innerHTML = FILTERS.map(([k, label]) => {
    const opts = f[k] || [];
    if (opts.length < 2 && !state.f[k]) return '';
    return `<div><p class="flabel">${label}</p><select data-f="${k}"><option value="">All</option>${opts.map(o =>
      `<option value="${esc(o.v)}" ${state.f[k] === o.v ? 'selected' : ''}>${esc(o.v === '(none)' ? 'Not set' : o.v === '(unknown)' ? 'Unknown' : o.v)} ${k === 'mine' && o.v === 'Not printed yet' ? '' : ` (${o.n})`}</option>`).join('')}</select></div>`;
  }).join('') + (Object.values(state.f).some(Boolean) || state.q ? '<button id="clear" class="ghost">Clear filters</button>' : '');
  $('#filters').querySelectorAll('select').forEach(s => s.onchange = () => { state.f[s.dataset.f] = s.value; go(); });
  const c = $('#clear');
  if (c) c.onclick = () => { state.f = {}; state.q = ''; $('#q').value = ''; go(); };
}

function renderBar() {
  document.querySelectorAll('#mode button').forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
  const sorts = SORT[state.mode];
  if (!sorts.some(s => s[0] === state.sort)) state.sort = 'name';
  $('#sort').innerHTML = sorts.map(([v, l]) => `<option value="${v}" ${v === state.sort ? 'selected' : ''}>${l}</option>`).join('');
}

function kitCard(k) {
  const img = k.cover ? `<img loading="lazy" src="/thumb/${k.cover}.webp" alt="">` :
    k.image ? `<img loading="lazy" src="/kitimg/${k.image}" alt="">` :
      `<div class="noimg">${k.slicer ? 'Slicer files only, no preview' : k.error ? 'Could not be read' : 'No preview'}</div>`;
  const sub = [k.faction, k.category].filter(Boolean).join(' · ');
  return `<div class="card" data-kit="${k.id}">${img}
    ${k.parts > 1 ? `<span class="badge">${k.parts} parts</span>` : ''}
    ${k.error ? `<span class="badge warn" style="top:auto;bottom:62px">Warning</span>` : ''}
    ${k.printed_n ? `<span class="owned">${k.printed_n} of ${k.parts} printed</span>` : ''}
    <div class="t">${esc(k.title || k.source)}</div><div class="s">${esc(sub || mb(k.bytes || 0))}</div></div>`;
}

function modelCard(m) {
  const sel = cart.has(m.id) ? 'sel' : '';
  const img = m.photo ? `<img loading="lazy" src="/photo/${m.photo}" alt="">` : m.sha1 && !m.error ? `<img loading="lazy" src="/thumb/${m.sha1}.webp" onerror="this.outerHTML='<div class=noimg>No preview</div>'" alt="">` :
    `<div class="noimg">${m.kind === 'slicer' ? `${esc(m.ext)} slicer file, no preview` : 'Could not be rendered'}</div>`;
  if (m.kind === 'slicer') m.part = m.part || 'Slicer file';
  const sub = [m.part, m.dz != null ? (m.scale_factor || oddScale(m) ? 'size needs fixing' : `${mm(m.dz)} mm tall`) : ''].filter(Boolean).join(' · ');
  return `<div class="card ${sel} ${m.flagged ? 'flagged' : ''}" data-model="${m.id}">${img}
    <button class="pick" data-pick="${m.id}" aria-label="Add to print list">${cart.has(m.id) ? '✓' : '+'}</button>
    <button class="favbtn ${m.favourite ? 'on' : ''}" data-fav="${m.id}" title="Favourite" aria-label="Favourite">★</button>
    <button class="flagbtn" data-flag="${m.id}" title="${m.flagged ? 'Remove flag' : 'Label looks wrong: flag it for review'}" aria-label="Flag wrong label">⚑</button>
    ${noPrint(m) ? '<span class="badge warn">Do not print</span>' : m.shells > 1 ? `<span class="badge">${m.shells} pieces</span>` : ''}
    ${m.printed ? `<span class="owned">${m.painted ? 'Painted' : 'Printed'}${m.qty > 1 ? ` ×${m.qty}` : ''}</span>` : ''}
    <div class="t">${esc(m.title || m.name)}</div><div class="s">${esc(sub || m.kit_title || '')}</div></div>`;
}

async function loadList(reset) {
  if (state.loading) return;
  state.loading = true;
  try {
  if (reset) { state.offset = 0; $('#view').innerHTML = '<div class="grid" id="grid"></div>'; $('#view').scrollTop = 0; }
  const d = await api(`/api/${state.mode}?${params({ offset: state.offset, limit: PAGE })}`);
  if (!$('#grid')) return;   // the user moved on while this was loading
  state.total = d.total;
  $('#grid').insertAdjacentHTML('beforeend', d.items.map(state.mode === 'kits' ? kitCard : modelCard).join(''));
  state.offset += d.items.length;
  $('#count').textContent = `${d.total.toLocaleString()} ${state.mode === 'kits' ? (d.total === 1 ? 'kit' : 'kits') : (d.total === 1 ? 'model' : 'models')}`;
  $('#addall').hidden = state.mode !== 'models' || !d.total;
  if (!d.total) $('#view').innerHTML = '<div class="empty">Nothing matches. Try fewer filters or a different word.</div>';
  } finally {
    state.loading = false;
  }
}

function go() {
  const onList = !location.hash || location.hash === '#/' || location.hash === '#';
  if (!onList) { location.hash = '#/'; return; }
  renderBar();
  if (state.facets) renderFilters();
  loadList(true);
}

function refreshFacets() { return api('/api/facets').then(f => { state.facets = f; renderFilters(); }); }

function zoom(src) {
  const z = document.createElement('div');
  z.id = 'zoom';
  z.innerHTML = `<img src="${src}" alt="">`;
  z.onclick = () => z.remove();
  document.body.append(z);
}

async function showKit(id) {
  closeViewer();
  $('#addall').hidden = true;
  const k = await api('/api/kit/' + id);
  // A kit always lists everything in it, even files shared with other kits, so "whole kit" really is whole.
  const models = k.models;
  const shared = models.filter(m => m.dup_of).length;
  $('#count').textContent = k.title;
  const dirs = new Map();
  for (const m of models) { const d = m.dir || ''; if (!dirs.has(d)) dirs.set(d, []); dirs.get(d).push(m); }
  const chips = [k.faction, k.category, k.scale, k.era, k.utype, k.armour, ...(k.tags ? k.tags.split(',') : [])].filter(Boolean);
  $('#view').innerHTML = `
    <button class="back" data-back>← Back</button>
    <div class="khead"><div class="info">
      <h2 data-name="kit" data-id="${k.id}">${esc(k.title)}<button class="pen" aria-label="Rename">✎</button></h2>
      <div class="meta">${models.length} files${shared ? `, ${shared} also found in other kits` : ''} ·${mb(k.bytes || 0)} · ${esc(k.source)}</div>
      <div class="chips">${chips.map(c => `<span class="chip">${esc(c)}</span>`).join('')}${k.reviewed ? '' : '<span class="chip">Not reviewed yet</span>'}${k.error ? '<span class="chip warn">Warnings</span>' : ''}</div>
      ${k.gaps.length ? `<details class="gaps"><summary>Possible gaps in this kit (${k.gaps.length})</summary><ul class="plain">${k.gaps.map(g => `<li>${esc(g)}</li>`).join('')}</ul></details>` : ''}
      ${k.unit ? `<p class="meta">Stands in for: <b>${esc(k.unit)}</b></p>` : ''}
      ${k.description ? `<p>${esc(k.description)}</p>` : ''}
      ${k.error ? `<p class="meta">${esc(k.error)}</p>` : ''}
      <div class="actions">${models.filter(m => m.tris != null && !m.error).length > 1 ? `<button id="whole3d">View whole kit in 3D</button>` : ''}<button class="primary" id="addkit">Add whole kit to print list${models.some(noPrint) ? ` (without ${models.filter(noPrint).length} preview files)` : ''}</button>
        <button id="delkit" class="ghost">Remove kit from list</button></div>
      ${editor('kit', k, [['title', 'Title'], ['faction', 'Faction'], ['category', 'Category'], ['scale', 'Scale'], ['tags', 'Tags, comma separated'], ['description', 'Description']])}
      ${k.copies.length ? `<details><summary>${k.copies.length} identical copies of this file</summary><ul class="plain">${k.copies.map(c => `<li>${esc(c.source)}</li>`).join('')}</ul></details>` : ''}
    </div></div>
    ${k.images.length ? `<div class="imgs">${k.images.map(i => `<img src="/kitimg/${i}" data-zoom alt="Kit preview">`).join('')}</div>` : ''}
    ${[...dirs].map(([d, ms]) => `${dirs.size > 1 || d ? `<h3 class="dir">${esc(d || 'Top level')} (${ms.length})</h3>` : ''}<div class="grid">${ms.map(modelCard).join('')}</div>`).join('')}`;
  $('#view').scrollTop = 0;
  $('#addkit').onclick = () => {
    const seen = new Set();   // the same file twice in a kit is one part, not two
    models.filter(m => !noPrint(m) && !(m.sha1 && seen.has(m.sha1))).forEach(m => { seen.add(m.sha1); cart.add(m.id); });
    saveCart();
    showKit(id);
  };
  $('#delkit').onclick = () => { models.forEach(m => cart.delete(m.id)); saveCart(); showKit(id); };
  if ($('#whole3d')) $('#whole3d').onclick = () => { location.hash = '#/assemble/' + id; };
  bindEditor();
}

function editor(type, o, fields) {
  return `<details><summary>Edit details</summary><form class="editgrid" data-edit="${type}" data-id="${o.id}">
    ${fields.map(([k, l]) => `<label>${l}<input name="${k}" value="${esc(o[k] || '')}"></label>`).join('')}
    <button type="submit">Save</button></form></details>`;
}
function bindEditor() {
  document.querySelectorAll('form[data-edit]').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const before = Object.fromEntries([...f.elements].filter(x => x.name).map(x => [x.name, x.defaultValue]));
    const fields = Object.fromEntries(new FormData(f));
    await post('/api/edit', { type: f.dataset.edit, id: +f.dataset.id, fields });
    rememberEdit(f.dataset.edit, +f.dataset.id, before, fields);
    route();
  });
}

async function showModel(id) {
  $('#addall').hidden = true;
  const m = await api('/api/model/' + id);
  $('#count').textContent = m.title || m.name;
  const inCart = cart.has(m.id);
  const hasMesh = m.tris != null && !m.error;
  const rowsHtml = [
    ['Size', dims(m) + (!m.scale_factor && oddScale(m) ? ' (file is in odd units, check the size in your slicer)' : '')],
    ['Size fix', m.scale_factor ? `About ${mm(m.scale_to)} mm at ×${+m.scale_factor.toPrecision(3)}. ${m.scale_why}. Tick "Apply size fixes" when exporting.` : ''],
    ['Real mini size', FIGURE_PARTS.includes(m.part) && hasMesh ? realSize(m) : ''],
    ['Stands in for', m.unit], ['Base size', m.base_mm], ['Pieces', m.shells], ['Triangles', m.tris?.toLocaleString()],
    ['Volume', m.volume != null ? `${(m.volume / 1000).toFixed(1)} ml` : ''],
    ['Part', (m.part || 'Not set') + (m.checked ? ' (checked by eye)' : '')], ['Supports', m.support], ['Tags', m.tags], ['File', `${m.ext} · ${mb(m.bytes)}` + (m.kind === 'slicer' && m.tris != null ? ' (slicer file: model shown without its supports)' : '')],
    ['Watertight', m.open_edges == null ? '' : m.open_edges ? `No, ${m.open_edges.toLocaleString()} open edges` : 'Yes'],
    ['Inside', m.dir],
  ].filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td>${esc(r[1])}</td></tr>`).join('');
  $('#view').innerHTML = `
    <button class="back" data-back>← Back</button>
    <div class="mview">
      <div id="stage">
        ${!hasMesh && m.kind === 'slicer' && m.sha1 ? `<img src="/thumb/${m.sha1}.webp" alt="Slicer preview" style="width:100%;height:100%;object-fit:contain">` : ''}
        <div id="stagemsg" ${!hasMesh && m.kind === 'slicer' && m.sha1 ? 'style="place-items:end center"' : ''}>${hasMesh ? 'Loading model…' : esc(m.error || (m.sha1 ? 'Preview stored in the slicer file. No 3D view for this format, but it exports normally.' : 'This slicer file has no preview. It can still be exported.'))}</div>
      </div>
      <div class="minfo">
        <h2 data-name="file" data-id="${m.id}">${esc(m.title || m.name)}<button class="pen" aria-label="Rename">✎</button></h2>
        <button class="link" data-kit="${m.kit_id}">${esc(m.kit_title)}</button>
        <div class="actions"><button class="primary" id="addone">${inCart ? 'Remove from print list' : 'Add to print list'}</button>
          ${hasMesh ? '<button id="tokb">Use in kitbash</button><button id="toblender">Send to Blender</button><button id="tocompare">Compare size</button>' : ''}</div>
        <div id="blstate" class="meta"></div>
        <div class="track">
          <button data-mark="favourite" class="${m.favourite ? 'on' : ''}">★ Favourite</button>
          <button data-mark="printed" class="${m.printed ? 'on' : ''}">Printed</button>
          <button data-mark="painted" class="${m.painted ? 'on' : ''}">Painted</button>
          <label>Copies <input id="qty" type="number" min="0" max="9999" value="${m.qty || 0}"></label>
        </div>
        <input id="mynote" placeholder="Your note on this model" value="${esc(m.my_note || '')}">
        <label class="flabel">Paint recipe <select id="recipe"><option value="">None</option>${m.all_recipes.map(r => `<option value="${r.id}" ${r.id === m.recipe.linked ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
        ${m.recipe.faction.length ? `<p class="meta">For ${esc(m.faction)}: ${m.recipe.faction.map(r => `<a href="#/paint">${esc(r.name)}</a>`).join(', ')}</p>` : ''}
        <details ${m.photos.length ? 'open' : ''}><summary>Your photos (${m.photos.length})</summary>
          <div class="myphotos">${m.photos.map(f => `<span><img src="/photo/${f}" data-zoom alt="Your photo"><button class="ghost" data-delphoto="${f}" aria-label="Delete photo">✕</button></span>`).join('')}</div>
          <label class="check"><input type="file" id="addphoto" accept="image/*" multiple></label></details>
        <details ${m.log.length ? 'open' : ''}><summary>Print log (${m.log.length})</summary>
          <ul class="plain">${m.log.map(l => `<li>${esc(l.date)} · ${l.result === 'failed' ? `<b class="bad">Failed</b>${l.fixed ? ', reprinted' : ''}` : 'Printed'}${l.resin ? ' · ' + esc(l.resin) : ''}${l.settings ? ' · ' + esc(l.settings) : ''}${l.note ? ' · ' + esc(l.note) : ''}</li>`).join('')}</ul>
          <div class="actions"><button id="logfailed">It failed, reprint it</button></div><div id="logbox"></div></details>
        ${m.flagged ? `<div class="flagnote">⚑ Flagged for review${m.flag_part ? `, you suggest: ${esc(m.flag_part)}` : ''}${m.flag_note ? `<br>${esc(m.flag_note)}` : ''}<br><button class="link" id="unflag">Remove flag</button></div>` :
    `<details class="flagform"><summary>⚑ Label looks wrong?</summary><form id="flagform" class="editgrid">
      <label>What should it be? (optional)<select name="suggested"><option value="">Not sure</option>${PART_TYPES.map(p => `<option>${p}</option>`).join('')}</select></label>
      <label>Note (optional)<input name="note" placeholder="For example: this is a backpack, not a torso"></label>
      <button type="submit">Flag for review</button></form></details>`}
        ${hasMesh ? `<img class="sheet" src="/sheet/${m.sha1}.webp" data-zoom alt="Six views: angled, front, back, left, right, top">` : ''}
        <table class="st">${rowsHtml}</table>
        <details><summary>Original filename</summary><p>${esc(m.name)}</p></details>
        ${m.same_file.length ? `<details open><summary>Same file in ${m.same_file.length} other place${m.same_file.length > 1 ? 's' : ''}</summary><ul class="plain">${m.same_file.map(s => `<li><button class="link" data-model="${s.id}">${esc(s.kit_title)}: ${esc(s.name)}</button></li>`).join('')}</ul></details>` : ''}
        ${m.same_name.length ? `<details><summary>Same name, different model (${m.same_name.length})</summary><ul class="plain">${m.same_name.map(s => `<li><button class="link" data-model="${s.id}">${esc(s.kit_title)}</button></li>`).join('')}</ul></details>` : ''}
        ${editor('file', m, [['title', 'Title'], ['part', 'Part type'], ['utype', 'Unit type'], ['era', 'Era'], ['armour', 'Armour mark'], ['base', 'Base size'], ['support', 'Supports'], ['tags', 'Tags, comma separated']])}
      </div>
    </div>
    ${m.versions.length ? `<h3 class="dir">Other versions of this model (${m.versions.length})</h3><div class="grid">${m.versions.map(modelCard).join('')}</div>` : ''}
    <div id="similar"></div>`;
  $('#view').scrollTop = 0;
  const marksOf = o => ({ favourite: !!o.favourite, printed: !!o.printed, painted: !!o.painted, qty: o.qty || 0, note: o.my_note || '' });
  const setMarks = async b => {
    await post('/api/mark', { id: m.id, ...b });
    refreshFacets();
    const n = await api('/api/model/' + id);
    if (location.hash === '#/model/' + id) {
      $('#qty').value = n.qty || 0;
      $('#mynote').value = n.my_note || '';
      document.querySelectorAll('[data-mark]').forEach(x => x.classList.toggle('on', !!n[x.dataset.mark]));
    }
    return marksOf(n);
  };
  const mark = async b => {
    const before = marksOf(await api('/api/model/' + id)), after = await setMarks(b);
    if (JSON.stringify(before) !== JSON.stringify(after)) remember(`marks on ${m.title || m.name}`, () => setMarks(before), () => setMarks(after));
  };
  document.querySelectorAll('[data-mark]').forEach(x => x.onclick = () => mark({ [x.dataset.mark]: !x.classList.contains('on') }));
  $('#qty').onchange = e => mark({ qty: +e.target.value });
  $('#mynote').onchange = e => mark({ note: e.target.value });
  $('#recipe').onchange = e => post('/api/recipe/link', { id: m.id, recipe: +e.target.value || null });
  $('#logbox').append(logForm([m.id], () => showModel(id)));
  $('#logfailed').onclick = async () => { await post('/api/log', { ids: [m.id], result: 'failed' }); cart.add(m.id); saveCart(); showModel(id); };
  $('#addphoto').onchange = async e => { for (const f of e.target.files) await post('/api/photo', { id: m.id, data: await shrink(f) }); showModel(id); };
  document.querySelectorAll('[data-delphoto]').forEach(b => b.onclick = async () => { await post('/api/photo/delete', { file: b.dataset.delphoto }); showModel(id); });
  const tb = $('#toblender');
  if (tb) tb.onclick = async () => {
    const el = $('#blstate');
    if ((m.tris || 0) > 3000000 && !confirm(`This model has ${(m.tris / 1e6).toFixed(1)} million triangles and will make your Blender file heavy. Send it anyway?`)) return;
    el.textContent = 'Sending to Blender…';
    const { job } = await post('/api/blender', { name: m.title || m.name, parts: [{ id: m.id }] });
    for (; ;) { const s = await api('/api/export/' + job); if (s.state !== 'running') { el.textContent = s.state === 'done' ? 'In Blender, in its own collection.' : `Could not reach Blender: ${s.errors.join('; ')}`; break; } await new Promise(r => setTimeout(r, 500)); }
  };
  const tc = $('#tocompare');
  if (tc) tc.onclick = () => { addToCompare(m.id); location.hash = '#/compare'; };
  const tk = $('#tokb');
  if (tk) tk.onclick = () => { addToKitbash(m); location.hash = '#/kitbash'; };
  if (hasMesh) api('/api/similar/' + id + '?limit=18').then(r => { const el = $('#similar'); if (el && r.length) el.innerHTML = `<h3 class="dir">More like this</h3><div class="grid">${r.map(modelCard).join('')}</div>`; });
  $('#addone').onclick = () => { toggle(m.id); showModel(id); };
  const ff = $('#flagform'), uf = $('#unflag');
  const again = () => { closeViewer(); refreshFacets(); showModel(id); };
  if (ff) ff.onsubmit = async e => { e.preventDefault(); await post('/api/flag', { id: m.id, ...Object.fromEntries(new FormData(ff)) }); again(); };
  if (uf) uf.onclick = async () => { await post('/api/unflag', { id: m.id }); again(); };
  bindEditor();
  if (hasMesh) openViewer($('#stage'), m);
}

async function showLists() {
  closeViewer();
  $('#addall').hidden = true;
  $('#count').textContent = 'My lists';
  const ls = await api('/api/lists');
  $('#view').innerHTML = ls.length ? `<div class="grid">${ls.map(l => `<div class="card" data-list="${l.id}" data-kind="${l.kind}">
    ${l.thumb ? `<img src="/listthumb/${l.id}.png?${Math.round(l.updated)}" alt="">` : l.first ? `<img loading="lazy" src="/thumb/${l.first}.webp" alt="">` : '<div class="noimg">Empty</div>'}
    <span class="badge">${{ kitbash: 'Kitbash', squad: 'Squad' }[l.kind] || 'List'}</span>
    <div class="t">${esc(l.name)}</div><div class="s">${l.count} parts</div>
    <div class="cardacts"><button data-listopen="${l.id}">${l.kind === 'kitbash' ? 'Open' : 'Load'}</button><button data-listadd="${l.id}">Add to print list</button><button class="ghost" data-listren="${l.id}" data-name="${esc(l.name)}">Rename</button><button class="ghost" data-listdel="${l.id}" aria-label="Delete ${esc(l.name)}">Delete</button></div>
  </div>`).join('')}</div>` : '<div class="empty">Nothing saved yet. Save a print list from its panel, or save a kitbash.</div>';
}

function realSize(m) {
  const n = nearest(m);
  if (!n) return '';
  const r = n.ratio;
  return r >= 0.93 && r <= 1.07 ? `About the size of a ${n.ref.name}` : `${r.toFixed(2)}× the size of a ${n.ref.name} (${n.ref.h} mm)`;
}

function shrink(file) {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = img.width * k;
      c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      ok(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = no;
    img.src = URL.createObjectURL(file);
  });
}

function renameInline(h) {
  const old = h.firstChild.textContent;
  const input = document.createElement('input');
  input.value = old;
  input.className = 'renamebox';
  input.setAttribute('aria-label', 'New name');
  h.replaceChildren(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async save => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== old) {
      await post('/api/edit', { type: h.dataset.name, id: +h.dataset.id, fields: { title: name } });
      rememberEdit(h.dataset.name, +h.dataset.id, { title: old }, { title: name });
      $('#count').textContent = name;
    }
    h.innerHTML = `${esc(save && name ? name : old)}<button class="pen" aria-label="Rename">✎</button>`;
  };
  input.onkeydown = e => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
}

async function showArmy() {
  closeViewer();
  $('#addall').hidden = true;
  $('#count').textContent = 'My army';
  const [rows, photos] = await Promise.all([api('/api/army'), api('/api/photos')]);
  const sum = k => rows.reduce((a, r) => a + r[k], 0);
  const copies = sum('copies'), painted = sum('painted_copies');
  const max = Math.max(1, ...rows.map(r => r.copies));
  $('#view').innerHTML = !rows.length ? '<div class="empty">Nothing here yet. Mark models as Printed or Painted on their page and your army shows up here.</div>' : `
    <div class="tiles">
      <div class="tile"><b>${copies.toLocaleString()}</b><span>models printed</span></div>
      <div class="tile"><b>${painted.toLocaleString()}</b><span>painted</span></div>
      <div class="tile"><b>${(copies - painted).toLocaleString()}</b><span>still to paint</span></div>
      <div class="tile"><b>${Math.round(painted / copies * 100)}%</b><span>painted so far</span></div>
    </div>
    <table class="army"><thead><tr><th>Faction</th><th>Printed</th><th>Painted</th><th class="barcol">Progress</th></tr></thead><tbody>
    ${rows.map(r => `<tr data-faction="${esc(r.faction)}" title="Show ${esc(r.faction)} models you printed"><td>${esc(r.faction)}</td><td>${r.copies}</td><td>${r.painted_copies}</td>
      <td class="barcol"><div class="bar" style="width:${Math.max(4, r.copies / max * 100)}%" title="${r.painted_copies} of ${r.copies} painted"><i style="width:${r.painted_copies / r.copies * 100}%"></i></div></td></tr>`).join('')}
    </tbody></table>`;
  if (photos.length) $('#view').insertAdjacentHTML(rows.length ? 'beforeend' : 'afterbegin', `<h3 class="dir">Your painted minis (${photos.length})</h3><div class="grid">${photos.map(p => `<div class="card" ${p.model_id ? `data-model="${p.model_id}"` : ''}><img loading="lazy" src="/photo/${p.file}" alt="Your photo"></div>`).join('')}</div>`);
}

async function saveCartList() {
  if (!cart.size) return;
  const name = prompt('Name for this list', $('#jobname').value === 'print-job' ? '' : $('#jobname').value);
  if (!name) return;
  const ls = await api('/api/lists');
  const same = ls.find(l => l.kind === 'selection' && l.name.toLowerCase() === name.trim().toLowerCase());
  if (same && !confirm(`Replace the saved list "${same.name}"?`)) return;
  await post('/api/list', { list_id: same?.id, name, kind: 'selection', items: [...cart].map(id => ({ id })) });
  $('#exportstate').textContent = `Saved as "${name}".`;
}

function saveCart() {
  const before = cartSeen, after = [...cart];
  const added = after.filter(i => !before.includes(i)).length, removed = before.filter(i => !cart.has(i)).length;
  if (added || removed) {
    const label = added && removed ? 'print list change' : added ? `${added} added to the print list` : `${removed} removed from the print list`;
    remember(label, () => setCart(before), () => setCart(after));
  }
  writeCart();
}

function setCart(ids) {
  cart = new Set(ids);
  writeCart();
  document.querySelectorAll('button.pick[data-pick]').forEach(b => {
    const on = cart.has(+b.dataset.pick);
    b.textContent = on ? '✓' : '+';
    b.closest('.card')?.classList.toggle('sel', on);
  });
  const m = location.hash.match(/^#\/model\/(\d+)/);
  if (m && $('#addone')) $('#addone').textContent = cart.has(+m[1]) ? 'Remove from print list' : 'Add to print list';
}

function writeCart() {
  cartSeen = [...cart];
  store.set('cart', cartSeen);
  if (location.hash.startsWith('#/planner')) route();   // the plan must never show a list that changed
  $('#cartn').textContent = cart.size;
  if (!$('#cart').hidden) renderCart();
}
function toggle(id) { cart.has(id) ? cart.delete(id) : cart.add(id); saveCart(); }

async function renderCart() {
  const ids = [...cart];
  const need = ids.filter(i => !cartInfo.has(i));
  for (let i = 0; i < need.length; i += 400) {
    (await api('/api/summary?ids=' + need.slice(i, i + 400).join(','))).forEach(m => cartInfo.set(m.id, m));
  }
  const items = ids.map(i => cartInfo.get(i)).filter(Boolean);
  const bytes = items.reduce((a, m) => a + (m.bytes || 0), 0);
  const vol = items.reduce((a, m) => a + (m.volume || 0), 0);
  const fixes = items.filter(m => m.scale_factor).length, previews = items.filter(noPrint).length;
  $('#cartsum').textContent = items.length ? `${items.length} files · ${mb(bytes)} · about ${(vol / 1000).toFixed(0)} ml solid volume` + (fixes ? ` · ${fixes} with a wrong file size` : '') + (previews ? ` · ${previews} marked do not print` : '') : 'Nothing selected yet. Use + on any model, or add a whole kit.';
  $('#fixrow').hidden = !fixes;
  const groups = new Map();
  for (const m of items) { const k = m.kit_title || '?'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
  $('#cartitems').innerHTML = [...groups].map(([k, ms]) => `<div class="cgroup">${esc(k)} (${ms.length})</div>` + ms.slice(0, 200).map(m =>
    `<div class="citem">${m.sha1 && !m.error ? `<img loading="lazy" src="/thumb/${m.sha1}.webp" alt="">` : '<img alt="">'}<span title="${esc(m.name)}">${noPrint(m) ? '⚠ ' : ''}${esc(m.title || m.name)}</span><button data-rm="${m.id}" aria-label="Remove">✕</button></div>`).join('')).join('');
  $('#export').disabled = !items.length;
}

async function doExport() {
  $('#export').disabled = true;
  const es = $('#exportstate');
  let job;
  try {
    ({ job } = await post('/api/export', { name: $('#jobname').value, ids: [...cart], dest: $('#jobdest').value.trim() || null, fix: $('#jobfix').checked }));
  } catch (e) {
    es.textContent = /library/.test(e.message) ? 'Choose a folder outside your model library.' : 'The export could not be started.';
    $('#export').disabled = false;
    return;
  }
  for (; ;) {
    const s = await api('/api/export/' + job);
    es.textContent = `Exporting ${s.done} of ${s.total}…`;
    if (s.state !== 'running') {
      es.innerHTML = s.state === 'done' ? `Done: ${s.done} files${s.scaled ? `, ${s.scaled} scaled` : ''}. <button class="link" id="reveal">Open folder</button>${s.errors.length ? ` ${s.errors.length} failed: ${esc(s.errors.slice(0, 3).join('; '))}` : ''}` : `Failed: ${esc(s.errors.join('; '))}`;
      const r = $('#reveal');
      if (r) r.onclick = () => post('/api/reveal', { folder: s.folder });
      break;
    }
    await new Promise(r => setTimeout(r, 400));
  }
  $('#export').disabled = false;
}

function setNav(n) { document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === n)); document.body.classList.toggle('wide', n === 'kitbash'); }
const kbHelpers = {
  api, post, esc, parts: PART_TYPES, addToCart: ids => { ids.forEach(i => cart.add(i)); saveCart(); }, facets: () => state.facets,
  search: t => { state.q = t; $('#q').value = t; state.f = {}; state.mode = 'kits'; location.hash = '#/'; if (location.hash === '#/') route(); },
  refreshBadges, cartIds: () => [...cart], toast, typing,
};
initHobby(kbHelpers);

async function refreshBadges() {
  const n = (await api('/api/wishes')).reduce((a, w) => a + w.new, 0);
  const b = $('#wishn');
  b.hidden = !n;
  b.textContent = n;
}

function route() {
  const h = location.hash;
  let m;
  closeAssembly();
  if ((m = h.match(/^#\/assemble\/(\d+)/))) {
    closeViewer();
    closeKitbash();
    setNav('browse');
    document.body.classList.add('wide');
    $('#addall').hidden = true;
    $('#count').textContent = 'Whole kit in 3D';
    return showAssembly($('#view'), kbHelpers, +m[1]);
  }
  if ((m = h.match(/^#\/kitbash(?:\/(\d+))?/))) { closeViewer(); setNav('kitbash'); $('#addall').hidden = true; $('#count').textContent = 'Kitbash builder'; return openKitbash($('#view'), kbHelpers, m[1]); }
  closeKitbash();
  if (h.startsWith('#/lists')) { setNav('lists'); return showLists(); }
  if (h.startsWith('#/army')) { setNav('army'); return showArmy(); }
  const pages = { '#/squad': ['squad', 'Squad builder', showSquad], '#/roster': ['roster', 'Army roster', showRoster], '#/paint': ['paint', 'Paint recipes', showPaint], '#/log': ['log', 'Print log', showLog], '#/wishes': ['wishes', 'Wishlist', showWishes] };
  if (h.startsWith('#/planner')) { closeViewer(); setNav('planner'); $('#addall').hidden = true; $('#count').textContent = 'Plate planner'; return showPlanner($('#view'), kbHelpers); }
  if (h.startsWith('#/compare')) { closeViewer(); setNav('compare'); $('#addall').hidden = true; $('#count').textContent = 'Size compare'; return showCompare($('#view'), kbHelpers); }
  const pg = Object.keys(pages).find(k => h.startsWith(k));
  if (pg) { closeViewer(); setNav(pages[pg][0]); $('#addall').hidden = true; $('#count').textContent = pages[pg][1]; return pages[pg][2]($('#view')); }
  setNav('browse');
  if ((m = h.match(/^#\/kit\/(\d+)/))) return showKit(+m[1]);
  if ((m = h.match(/^#\/model\/(\d+)/))) return showModel(+m[1]);
  closeViewer();
  renderBar();
  if (state.facets) renderFilters();
  loadList(true);
}

document.addEventListener('click', e => {
  const t = e.target;
  const pick = t.closest('button.pick[data-pick]');
  if (pick) {
    const id = +pick.dataset.pick;
    toggle(id);
    pick.textContent = cart.has(id) ? '✓' : '+';
    pick.closest('.card').classList.toggle('sel', cart.has(id));
    return;
  }
  const fr = t.closest('[data-faction]');
  if (fr) { state.mode = 'models'; state.q = ''; $('#q').value = ''; state.f = { faction: fr.dataset.faction, mine: 'Printed' }; location.hash = '#/'; return; }
  const lo = t.closest('[data-listopen]'), la = t.closest('[data-listadd]'), ld = t.closest('[data-listdel]');
  if (lo || la) {
    const id = (lo || la).dataset.listopen || (lo || la).dataset.listadd;
    if (lo && t.closest('[data-kind=kitbash]')) { location.hash = '#/kitbash/' + id; return; }
    api('/api/list/' + id).then(l => {
      if (lo) cart.clear();
      l.items.forEach(i => cart.add(i.id));
      saveCart();
      $('#cart').hidden = false;
      renderCart();
      $('#exportstate').textContent = (l.missing ? `${l.missing} files are no longer in the library. ` : '') + `"${l.name}" ${lo ? 'loaded' : 'added'}.`;
      if (lo) $('#jobname').value = l.name;
    });
    return;
  }
  const lr = t.closest('[data-listren]');
  if (lr) { const n = prompt('New name', lr.dataset.name); if (n) post('/api/list/rename', { id: +lr.dataset.listren, name: n }).then(showLists); return; }
  if (t.closest('.pen')) { renameInline(t.closest('h2')); return; }
  if (ld) { if (confirm('Delete this saved list?')) post('/api/list/delete', { id: +ld.dataset.listdel }).then(showLists); return; }
  const fv = t.closest('[data-fav]');
  if (fv) {
    const id = +fv.dataset.fav, on = !fv.classList.contains('on');
    const set = v => {
      document.querySelectorAll(`[data-fav="${id}"]`).forEach(b => b.classList.toggle('on', v));
      return post('/api/mark', { id, favourite: v }).then(refreshFacets);
    };
    set(on);
    remember(on ? 'favourite added' : 'favourite removed', () => set(!on), () => set(on));
    return;
  }
  const fl = t.closest('[data-flag]');
  if (fl) {
    const card = fl.closest('.card'), on = card.classList.toggle('flagged');
    post(on ? '/api/flag' : '/api/unflag', { id: +fl.dataset.flag }).then(refreshFacets);
    fl.title = on ? 'Remove flag' : 'Label looks wrong: flag it for review';
    return;
  }
  const rm = t.closest('[data-rm]');
  if (rm) { cart.delete(+rm.dataset.rm); saveCart(); return; }
  if (t.closest('[data-back]')) { history.back(); return; }
  if (t.matches('[data-zoom]')) { zoom(t.src); return; }
  const kit = t.closest('[data-kit]');
  if (kit) { location.hash = '#/kit/' + kit.dataset.kit; return; }
  const mdl = t.closest('[data-model]');
  if (mdl) { location.hash = '#/model/' + mdl.dataset.model; }
});

$('#view').addEventListener('scroll', e => {
  const v = e.target;
  if ($('#grid') && state.offset < state.total && v.scrollTop + v.clientHeight > v.scrollHeight - 900) loadList(false);
});
let timer;
$('#q').oninput = e => { clearTimeout(timer); timer = setTimeout(() => { state.q = e.target.value.trim(); go(); }, 220); };
document.querySelectorAll('#mode button').forEach(b => b.onclick = () => { state.mode = b.dataset.mode; store.set('mode', state.mode); go(); });
$('#sort').onchange = e => { state.sort = e.target.value; go(); };
$('#copies').onchange = e => { state.copies = e.target.checked; go(); };
$('#cartbtn').onclick = () => { const c = $('#cart'); c.hidden = !c.hidden; if (!c.hidden) renderCart(); };
$('#cartclose').onclick = () => { $('#cart').hidden = true; };
$('#cartclear').onclick = () => { cart.clear(); saveCart(); route(); };
$('#export').onclick = doExport;
$('#cartsave').onclick = saveCartList;
$('#cartplan').onclick = () => { if (location.hash === '#/planner') route(); else location.hash = '#/planner'; };
$('#cartlog').onclick = () => {
  const box = $('#cartlogbox');
  box.replaceChildren(logForm([...cart], () => { box.replaceChildren(); $('#exportstate').textContent = `Logged ${cart.size} files in the print log.`; }));
};
$('#addall').onclick = async () => {
  const ids = await api('/api/ids?' + params({ printable: 1 }));
  if (ids.length > 300 && !confirm(`Add ${ids.length} models to the print list?`)) return;
  ids.forEach(i => cart.add(i));
  saveCart();
  loadList(true);
};
window.addEventListener('hashchange', route);
// Another tab changed the print list: follow it instead of overwriting it later
window.addEventListener('storage', e => { if (e.key === 'cart') setCart(store.get('cart', [])); });
window.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !/^[zy]$/i.test(e.key)) return;
  if (typing(e.target) || /^#\/(kitbash|assemble)/.test(location.hash)) return;   // text boxes and the 3D editors have their own undo
  e.preventDefault();
  undoStep(e.key.toLowerCase() === 'y' || e.shiftKey);
});

$('#cartn').textContent = cart.size;
refreshFacets();
refreshBadges();
renderBar();
route();
