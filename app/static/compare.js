// Size comparison: your models beside reference minis, all at the same true scale on a millimetre ruler.
import { MINIS, nearest, FIGURE_PARTS } from './reference.js';

let h = null;
const $ = s => document.querySelector(s);
const KEY = 'compare';
const load = () => { try { return { ids: [], refs: ['marine', 'termie'], view: {}, scale: {}, link: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ids: [], refs: ['marine', 'termie'], view: {}, scale: {}, link: true }; } };
const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { } };
export function addToCompare(id) { const s = load(); if (!s.ids.includes(id)) s.ids.push(id); save(s); }

// A file known to be the wrong size starts at its corrected size
const pct = (s, m) => s.scale[m.id] || (m.scale_factor ? Math.round(m.scale_factor * 1000) / 10 : 100);

// Tiles of the six-view sheet: 1 front, 3 left, 5 top. Each view shows width, height.
const VIEWS = { front: { tile: 1, w: 'dx', h: 'dz', label: 'Front' }, side: { tile: 3, w: 'dy', h: 'dz', label: 'Side' }, top: { tile: 5, w: 'dx', h: 'dy', label: 'Top' } };

function modelImg(m, s, px, ground, x) {
  const v = VIEWS[s.view[m.id] || 'front'];
  const k = pct(s, m) / 100;
  const w = m[v.w] * k, hh = m[v.h] * k;
  const span = Math.max(w, hh) * 1.1;   // the render frames the larger side with a 10% border
  const size = span * px;
  const col = v.tile % 3, row = Math.floor(v.tile / 3);
  const left = x + (w * px - size) / 2;
  const top = ground - hh * px - (size - hh * px) / 2;
  return { html: `<div class="cmimg" style="left:${left}px;top:${top}px;width:${size}px;height:${size}px;background-image:url(/sheet/${m.sha1}.webp);background-size:${size * 3}px ${size * 2}px;background-position:${-col * size}px ${-row * size}px"></div>`, w: w * px, hh };
}

function refShape(r, px, ground, x) {
  const H = r.h * px, W = r.w * px;
  if (r.kind === 'vehicle') {
    return `<svg class="cmref" style="left:${x}px;top:${ground - H}px" width="${W}" height="${H}" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="M4 92 L4 42 L18 16 L82 16 L96 42 L96 92 Z" /></svg>`;
  }
  const head = r.kind === 'walker' ? 'M38 10h24v16H38z' : 'M50 3a9 9 0 1 1-.01 0z';
  return `<svg class="cmref" style="left:${x}px;top:${ground - H}px" width="${W}" height="${H}" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${head}"/><path d="M28 24h44l6 32-8 2-3-16v22l5 26H58l-6-24h-4l-6 24H28l5-26V42l-3 16-8-2z"/><path d="M4 94h92v5H4z"/></svg>`;
}

function draw(s, models) {
  const box = $('#cmstage');
  const refs = MINIS.filter(r => s.refs.includes(r.id));
  const k = m => pct(s, m) / 100;
  const heights = [...refs.map(r => r.h), ...models.map(m => { const v = VIEWS[s.view[m.id] || 'front']; return m[v.h] * k(m); }), 30];
  const widths = [...refs.map(r => r.w), ...models.map(m => { const v = VIEWS[s.view[m.id] || 'front']; return m[v.w] * k(m); })];
  const tall = Math.max(...heights), gap = 14;
  const H = Math.max(320, box.clientHeight || 420), Wd = box.clientWidth || 900;
  const px = Math.min((H - 70) / tall, (Wd - 70 - gap * widths.length) / Math.max(widths.reduce((a, b) => a + b, 0), 1));
  const ground = H - 44;
  const step = [5, 10, 25, 50, 100, 200, 500].find(t => t * px >= 34) || 1000;
  let html = '';
  for (let mm = 0; mm <= tall * 1.08; mm += step) html += `<div class="cmline" style="top:${ground - mm * px}px"><span>${mm} mm</span></div>`;
  let x = 56;
  for (const r of refs) {
    html += refShape(r, px, ground, x);
    html += `<div class="cmlab" style="left:${x}px;top:${ground + 4}px;width:${Math.max(r.w * px, 74)}px"><b>${h.esc(r.name)}</b><br>${r.h} mm</div>`;
    x += Math.max(r.w * px, 74) + gap;
  }
  for (const m of models) {
    const a = modelImg(m, s, px, ground, x);
    html += a.html;
    html += `<div class="cmlab" style="left:${x}px;top:${ground + 4}px;width:${Math.max(a.w, 74)}px"><b>${h.esc((m.title || m.name).slice(0, 22))}</b><br>${Math.round(a.hh)} mm</div>`;
    x += Math.max(a.w, 74) + gap;
  }
  box.innerHTML = html;
}

function table(s, models) {
  const marine = MINIS.find(r => r.id === 'marine');
  $('#cmrows').innerHTML = models.map(m => {
    const big = Math.max(m.dx, m.dy, m.dz), k = pct(s, m) / 100, n = FIGURE_PARTS.includes(m.part) ? nearest({ ...m, scale_factor: k }) : null;
    const fit = marine.h / big * 100;
    return `<tr><td>${h.esc(m.title || m.name)}<br><small>${h.esc(m.kit_title || '')}</small></td>
      <td>${Math.round(m.dx * k)} × ${Math.round(m.dy * k)} × ${Math.round(m.dz * k)} mm${k !== 1 ? `<br><small>File: ${Math.round(big)} mm</small>` : ''}</td>
      <td>${n ? `${n.ratio >= 0.95 && n.ratio <= 1.05 ? 'About the size of' : `${n.ratio.toFixed(2)}× the size of`} a ${h.esc(n.ref.name)}` : `<small>${h.esc(m.part || 'Part')}: compare in the lineup</small>`}</td>
      <td><select data-v="${m.id}" aria-label="View">${Object.entries(VIEWS).map(([id, v]) => `<option value="${id}" ${(s.view[m.id] || 'front') === id ? 'selected' : ''}>${v.label}</option>`).join('')}</select></td>
      <td class="cmscale"><input type="number" min="1" max="2000" data-s="${m.id}" value="${pct(s, m)}" aria-label="Scale percent">% <button class="link" data-match="${m.id}" title="Longest side to ${marine.h} mm">Match marine (${Math.round(fit)}%)</button></td>
      <td><button data-keep="${m.id}" ${Math.abs(pct(s, m) / 100 - (m.scale_factor || 1)) < 0.001 ? 'disabled' : ''}>Use for export</button> <button class="ghost" data-rm="${m.id}" aria-label="Remove">✕</button></td></tr>`;
  }).join('');
}

export async function showCompare(view, helpers) {
  h = helpers;
  const s = load();
  view.innerHTML = `<div class="cmtop"><div class="cmrefs">${MINIS.map(r => `<label class="check" title="${h.esc(r.how)}${r.base ? `, base ${h.esc(r.base)}` : ''}"><input type="checkbox" data-ref="${r.id}" ${s.refs.includes(r.id) ? 'checked' : ''}> ${h.esc(r.name)}</label>`).join('')}</div>
    <div class="cmadd"><input id="cmq" type="search" placeholder="Add a model, for example dreadnought" autocomplete="off"><div id="cmhits"></div></div>
    <label class="check" title="Changing one part changes the other parts of the same kit by the same amount"><input id="cmlink" type="checkbox" ${s.link ? 'checked' : ''}> Keep parts of one kit the same size</label></div>
    <div id="cmstage" class="cmstage"></div>
    <table class="army cmtable"><thead><tr><th>Model</th><th>Size</th><th>Compared to real minis</th><th>View</th><th>Scale</th><th></th></tr></thead><tbody id="cmrows"></tbody></table>
    <p class="meta">Reference sizes are typical, not official: heroic minis vary and raised weapons add height. Hover a name above to see where its number comes from.</p>`;
  let models = s.ids.length ? await h.api('/api/summary?ids=' + s.ids.join(',')) : [];
  models = models.filter(m => m.dz != null && m.sha1);
  const refresh = () => { save(s); draw(s, models); table(s, models); bindRows(); };
  const setPct = (m, value) => {
    const r = value / pct(s, m);
    for (const x of s.link ? models.filter(o => o.kit_id === m.kit_id) : [m]) s.scale[x.id] = Math.round(pct(s, x) * r * 10) / 10;
    s.scale[m.id] = value;
  };
  const bindRows = () => {
    view.querySelectorAll('[data-v]').forEach(i => i.onchange = () => { s.view[i.dataset.v] = i.value; refresh(); });
    view.querySelectorAll('[data-s]').forEach(i => i.onchange = () => { setPct(models.find(x => x.id === +i.dataset.s), Math.max(1, +i.value || 100)); refresh(); });
    view.querySelectorAll('[data-match]').forEach(b => b.onclick = () => { const m = models.find(x => x.id === +b.dataset.match); setPct(m, Math.round(MINIS.find(r => r.id === 'marine').h / Math.max(m.dx, m.dy, m.dz) * 100)); refresh(); });
    view.querySelectorAll('[data-keep]').forEach(b => b.onclick = async () => {
      const m = models.find(x => x.id === +b.dataset.keep), r = pct(s, m) / 100 / (m.scale_factor || 1);
      // Linked: every part of the kit changes by the same amount, so parts swapped in later still match
      const parts = s.link ? (await h.api('/api/kit/' + m.kit_id)).models : [m];
      await h.post('/api/userscale', { items: parts.map(x => ({ id: x.id, factor: (x.scale_factor || 1) * r })) });
      for (const x of parts) {
        const shown = models.find(o => o.id === x.id);
        if (shown) { shown.scale_factor = (x.scale_factor || 1) * r; delete s.scale[x.id]; }
      }
      refresh();
    });
    view.querySelectorAll('.cmtable [data-rm]').forEach(b => b.onclick = e => { e.stopPropagation(); const id = +b.dataset.rm; s.ids = s.ids.filter(x => x !== id); models = models.filter(m => m.id !== id); refresh(); });
  };
  $('#cmlink').onchange = e => { s.link = e.target.checked; save(s); };
  view.querySelectorAll('[data-ref]').forEach(i => i.onchange = () => { s.refs = i.checked ? [...s.refs, i.dataset.ref] : s.refs.filter(x => x !== i.dataset.ref); refresh(); });
  let t;
  const hits = $('#cmhits');
  $('#cmq').oninput = e => {
    clearTimeout(t);
    t = setTimeout(async () => {
      const q = e.target.value.trim();
      if (!q) { hits.innerHTML = ''; return; }
      const d = await h.api('/api/models?limit=8&q=' + encodeURIComponent(q));
      hits.innerHTML = d.items.filter(m => m.dz != null).map(m => `<button data-add="${m.id}"><img src="/thumb/${m.sha1}.webp" alt=""><span>${h.esc(m.title || m.name)}</span></button>`).join('');
      hits.querySelectorAll('[data-add]').forEach(b => b.onclick = () => { const m = d.items.find(x => x.id === +b.dataset.add); if (!s.ids.includes(m.id)) { s.ids.push(m.id); models.push(m); } hits.innerHTML = ''; $('#cmq').value = ''; refresh(); });
    }, 220);
  };
  const ro = new ResizeObserver(() => { if ($('#cmstage')) draw(s, models); else ro.disconnect(); });
  ro.observe($('#cmstage'));
  refresh();
}
