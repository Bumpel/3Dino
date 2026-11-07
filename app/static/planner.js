// Plate planner: packs the print list onto a printer's build plate. Footprints are bounding boxes, so the result is a
// safe estimate: a slicer can usually nest a little tighter.
import { PRINTERS } from './reference.js';

let h = null;
const $ = s => document.querySelector(s);
const KEY = 'planner';
const defaults = { printer: 's4u16', spacing: 2, margin: 3, extraZ: 5, orient: 'stored', layer: 0.05, sec: 6, price: 30, fixes: false, custom: { x: 200, y: 120, z: 200 }, qty: {} };
const MAX_COPIES = 500;
const atLeast = (v, min, fallback) => { const n = v === '' || v == null ? NaN : +v; return Number.isFinite(n) ? Math.max(min, n) : fallback; };

/** Typed or stored values can be anything. A negative margin or gap would make things look like they fit. */
function sane(s) {
  const c = s.custom || {};
  return {
    ...s, spacing: atLeast(s.spacing, 0, defaults.spacing), margin: atLeast(s.margin, 0, defaults.margin), extraZ: atLeast(s.extraZ, 0, defaults.extraZ),
    layer: atLeast(s.layer, 0.01, defaults.layer), sec: atLeast(s.sec, 0.5, defaults.sec), price: atLeast(s.price, 0, defaults.price), qty: s.qty || {},
    custom: { x: atLeast(c.x, 1, defaults.custom.x), y: atLeast(c.y, 1, defaults.custom.y), z: atLeast(c.z, 1, defaults.custom.z) },
  };
}
const copies = (s, m) => Math.min(MAX_COPIES, Math.round(atLeast(s.qty[m.id], 0, 1)));
const load = () => { try { return sane({ ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }); } catch { return sane({ ...defaults }); } };
const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { } };

/** MaxRects packing with best-short-side fit. */
class Bin {
  constructor(w, d) { this.w = w; this.d = d; this.free = [{ x: 0, y: 0, w, h: d }]; this.used = []; }
  find(w, d) {
    let best = null, score = Infinity;
    for (const f of this.free) {
      for (const [a, b, rot] of [[w, d, false], [d, w, true]]) {
        if (a <= f.w && b <= f.h) {
          const s = Math.min(f.w - a, f.h - b);
          if (s < score) { score = s; best = { x: f.x, y: f.y, w: a, h: b, rot }; }
        }
      }
    }
    return best;
  }
  place(r) {
    const out = [];
    for (const f of this.free) {
      if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) { out.push(f); continue; }
      if (r.x > f.x) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
      if (r.x + r.w < f.x + f.w) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h });
      if (r.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
      if (r.y + r.h < f.y + f.h) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h });
    }
    this.free = out.filter((a, i) => !out.some((b, j) => i !== j && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h && (j < i || a.w !== b.w || a.h !== b.h || a.x !== b.x || a.y !== b.y)));
    this.used.push(r);
  }
  clone() { const b = new Bin(this.w, this.d); b.free = this.free.map(f => ({ ...f })); return b; }
}

function footprint(m, s) {
  const k = s.fixes && m.scale_factor ? m.scale_factor : 1;
  const d = [m.dx * k, m.dy * k, m.dz * k];
  if (s.orient === 'flat') { const a = [...d].sort((p, q) => q - p); return { w: a[0], d: a[1], z: a[2] }; }
  if (s.orient === 'up') { const a = [...d].sort((p, q) => p - q); return { w: a[1], d: a[0], z: a[2] }; }
  return { w: d[0], d: d[1], z: d[2] };
}

export function plan(items, p, raw) {
  const s = sane(raw);
  const W = p.x - 2 * s.margin, D = p.y - 2 * s.margin, Z = p.z - s.extraZ;
  const jobs = [], tooBig = [], unknown = [];
  for (const m of items) {
    const n = copies(s, m);
    if (m.dz == null) { if (n) unknown.push({ m, n }); continue; }
    const f = footprint(m, s);
    const a = f.w + s.spacing, b = f.d + s.spacing;
    const fits = (a <= W + s.spacing && b <= D + s.spacing) || (b <= W + s.spacing && a <= D + s.spacing);
    if (!fits || f.z > Z) { if (n) tooBig.push({ m, f, n, why: f.z > Z ? `${f.z.toFixed(1)} mm tall, this printer has ${Math.max(0, Z).toFixed(1)} mm` : `${f.w.toFixed(1)} × ${f.d.toFixed(1)} mm footprint is too big` }); continue; }
    for (let i = 0; i < n; i++) jobs.push({ m, f, a, b });
  }
  jobs.sort((x, y) => y.a * y.b - x.a * x.b);
  const plates = [];
  for (const j of jobs) {
    let done = false;
    for (const pl of plates) {
      if (j.a >= pl.failA && j.b >= pl.failB) continue;   // something no bigger already failed on this plate
      const r = pl.bin.find(j.a, j.b);
      if (r) { pl.bin.place({ ...r, job: j }); done = true; break; }
      pl.failA = j.a;
      pl.failB = j.b;
    }
    if (!done) {
      const pl = { bin: new Bin(W + s.spacing, D + s.spacing), failA: Infinity, failB: Infinity };
      pl.bin.place({ ...pl.bin.find(j.a, j.b), job: j });
      plates.push(pl);
    }
  }
  for (const pl of plates) {
    const u = pl.bin.used;
    pl.tallest = Math.max(...u.map(r => r.job.f.z));
    pl.area = u.reduce((a, r) => a + r.job.f.w * r.job.f.d, 0);
    pl.fill = pl.area / (W * D);
    pl.ml = u.reduce((a, r) => { const k = s.fixes && r.job.m.scale_factor ? r.job.m.scale_factor ** 3 : 1; return a + (r.job.m.volume || 0) * k / 1000; }, 0);
    const layers = (pl.tallest + s.extraZ) / s.layer;
    pl.hours = layers * s.sec / 3600;
    const probe = pl.bin.clone();
    let more = 0, r;
    while (more < 300 && (r = probe.find(32 + s.spacing, 32 + s.spacing))) { probe.place(r); more++; }
    pl.more = more;
  }
  return { plates, tooBig, unknown, W, D, Z, count: jobs.length, tooBigCount: tooBig.reduce((t, x) => t + x.n, 0) };
}

function plateSvg(pl, i, res, p, s) {
  const pad = s.margin;
  const rects = pl.bin.used.map(r => {
    const j = r.job, x = r.x + pad, y = r.y + pad, w = r.w - s.spacing, d = r.h - s.spacing;
    const label = `${j.m.title || j.m.name}: ${Math.round(j.f.w)} × ${Math.round(j.f.d)} × ${Math.round(j.f.z)} mm`;
    const tile = s.orient === 'stored' && j.m.sha1;
    const img = tile
      ? `<svg x="0" y="0" width="${r.rot ? d : w}" height="${r.rot ? w : d}" viewBox="1024 512 512 512" preserveAspectRatio="xMidYMid slice"><image href="/sheet/${j.m.sha1}.webp" width="1536" height="1024"/></svg>`
      : (j.m.sha1 ? `<image href="/thumb/${j.m.sha1}.webp" width="${r.rot ? d : w}" height="${r.rot ? w : d}" preserveAspectRatio="xMidYMid meet"/>` : '');
    const turn = r.rot ? `translate(${x + w} ${y}) rotate(90)` : `translate(${x} ${y})`;
    return `<g><title>${h.esc(label)}</title><g transform="${turn}">${img}</g><rect x="${x}" y="${y}" width="${w}" height="${d}" rx="1" class="plr"/></g>`;
  }).join('');
  return `<svg class="plate" viewBox="0 0 ${p.x} ${p.y}" role="img" aria-label="Plate ${i + 1} layout">
    <rect width="${p.x}" height="${p.y}" rx="3" class="plbed"/>
    <rect x="${pad}" y="${pad}" width="${p.x - 2 * pad}" height="${p.y - 2 * pad}" class="plarea"/>${rects}</svg>`;
}

const fmtH = x => x >= 1 ? `${x.toFixed(1)} h` : `${Math.round(x * 60)} min`;

const compareRows = (all, items, s, p, res) => all.filter(x => x.group !== 'Your printer' || s.printer === 'custom').map(x => {
  const r = x.id === p.id ? res : plan(items, x, s);
  return `<tr data-pick="${x.id}" class="${x.id === p.id ? 'on' : ''}"><td>${h.esc(x.name)}${x.ok ? '' : ' <small>check size</small>'}</td><td>${Math.round(x.x)} × ${Math.round(x.y)} × ${Math.round(x.z)}</td><td>${r.plates.length}</td><td>${r.tooBigCount || ''}</td><td>${fmtH(r.plates.reduce((a, q) => a + q.hours, 0))}</td></tr>`;
}).join('');

function render(view, items, s) {
  const all = [...PRINTERS, { id: 'custom', group: 'Your printer', name: 'Custom size', ...s.custom, ok: true }];
  const p = all.find(x => x.id === s.printer) || all[0];
  const res = plan(items, p, s);
  const ml = res.plates.reduce((a, q) => a + q.ml, 0) * 1.1;
  const hours = res.plates.reduce((a, q) => a + q.hours, 0);
  const cost = ml * 1.1 / 1000 * s.price;
  const out = $('#plresult');
  const planned = items.filter(m => copies(s, m) > 0);
  const wrongSize = s.fixes ? 0 : planned.filter(m => m.scale_factor).length;
  const previews = planned.filter(m => (m.tags || '').includes('do not print')).length;
  const lost = h.cartIds().length - items.length;
  const heavy = res.count + res.tooBigCount > 1500;   // comparing every printer would freeze the page
  out.innerHTML = `
    ${p.ok ? '' : `<div class="flagnote">The size of the ${h.esc(p.name)} could not be confirmed from a published spec. Check it against your printer, or use Custom size.</div>`}
    ${wrongSize ? `<div class="flagnote">${wrongSize} ${wrongSize === 1 ? 'file is' : 'files are'} known to be the wrong size and ${wrongSize === 1 ? 'is' : 'are'} planned at file size. Tick Use size fixes for the real result.</div>` : ''}
    ${previews ? `<div class="flagnote">${previews} preview ${previews === 1 ? 'file is' : 'files are'} in this plan and not meant for printing.</div>` : ''}
    ${lost > 0 ? `<div class="flagnote">${lost} ${lost === 1 ? 'file' : 'files'} on the print list ${lost === 1 ? 'is' : 'are'} no longer in the library and left out.</div>` : ''}
    ${res.unknown.length ? `<div class="flagnote">${res.unknown.length} ${res.unknown.length === 1 ? 'file has' : 'files have'} no known size and ${res.unknown.length === 1 ? 'is' : 'are'} left out: ${res.unknown.slice(0, 5).map(t => h.esc(t.m.title || t.m.name)).join(', ')}${res.unknown.length > 5 ? ', and more' : ''}.</div>` : ''}
    <div class="tiles">
      <div class="tile"><b>${res.plates.length}</b><span>plate${res.plates.length === 1 ? '' : 's'} on the ${h.esc(p.name)}</span></div>
      <div class="tile"><b>${res.count}</b><span>parts placed</span></div>
      <div class="tile"><b>${Math.round(ml)} ml</b><span>resin, roughly (${s.price ? `about ${cost.toFixed(2)} at your price` : 'set a price for cost'})</span></div>
      <div class="tile"><b>${fmtH(hours)}</b><span>print time, roughly</span></div>
    </div>
    ${res.tooBig.length ? `<div class="flagnote"><b>${res.tooBigCount} will not fit this printer.</b><ul class="plain">${res.tooBig.slice(0, 8).map(t => `<li>${t.n > 1 ? `${t.n}× ` : ''}${h.esc(t.m.title || t.m.name)}: ${h.esc(t.why)}${t.m.scale_factor && !s.fixes ? ' (this file is a wrong size, try Use size fixes)' : ''}</li>`).join('')}${res.tooBig.length > 8 ? `<li>and ${res.tooBig.length - 8} more</li>` : ''}</ul></div>` : ''}
    <div class="plgrid">${res.plates.map((q, i) => `<div class="plwrap"><div class="rosterhead"><b>Plate ${i + 1}</b><span class="meta">${q.bin.used.length} parts · ${Math.round(q.fill * 100)}% of the plate used · tallest ${Math.round(q.tallest)} mm · ${fmtH(q.hours)}</span></div>
      ${plateSvg(q, i, res, p, s)}<p class="meta">${q.more ? `Room for about ${q.more} more ${q.more === 1 ? 'mini' : 'minis'} on 32 mm bases.` : 'This plate is full.'}</p></div>`).join('')}</div>
    <h3 class="dir">This job on other printers</h3>
    ${heavy ? '<button id="plall">Compare all printers</button> <span class="meta">This list is large, so comparing takes a moment.</span>' : ''}
    <table class="army pltable" ${heavy ? 'hidden' : ''}><thead><tr><th>Printer</th><th>Build size (mm)</th><th>Plates</th><th>Will not fit</th><th>Print time</th></tr></thead><tbody id="plrows">
    ${heavy ? '' : compareRows(all, items, s, p, res)}
    </tbody></table>`;
  const bindPick = () => out.querySelectorAll('[data-pick]').forEach(t => t.onclick = () => { s.printer = t.dataset.pick; save(s); $('#plprinter').value = s.printer; syncCustom(s); render(view, items, s); });
  bindPick();
  if ($('#plall')) $('#plall').onclick = e => {
    e.target.textContent = 'Comparing…';
    setTimeout(() => {
      $('#plrows').innerHTML = compareRows(all, items, s, p, res);
      out.querySelector('.pltable').hidden = false;
      e.target.nextElementSibling.remove();
      e.target.remove();
      bindPick();
    }, 30);
  };
  $('#plexport').hidden = !res.plates.length;
  $('#plexport').onclick = async () => {
    const st = $('#plstate'), btn = $('#plexport');
    btn.disabled = true;
    const members = res.plates.map((q, i) => {
      const counts = {};
      for (const r of q.bin.used) counts[r.job.m.id] = (counts[r.job.m.id] || 0) + 1;
      return { label: `Plate ${i + 1}`, ids: Object.keys(counts).map(Number), counts };
    });
    try {
      const { job } = await h.post('/api/squad/export', { name: `Plates for ${p.name}`, members, fix: s.fixes });
      for (; ;) {
        const x = await h.api('/api/export/' + job);
        st.textContent = `Exporting ${x.done} of ${x.total}…`;
        if (x.state !== 'running') {
          const errs = (x.errors || []).join('; ');
          st.innerHTML = x.state === 'done'
            ? `Exported, one folder per plate. File names end in x2, x3 and so on when a plate needs more copies.${s.orient === 'stored' ? '' : ' The files keep their stored orientation, so turn them in your slicer.'}${errs ? ` Check these: ${h.esc(errs)}.` : ''} <button class="link" id="plreveal">Open folder</button>`
            : `Failed: ${h.esc(errs || 'the app was restarted')}`;
          const b = $('#plreveal');
          if (b) b.onclick = () => h.post('/api/reveal', { folder: x.folder });
          break;
        }
        await new Promise(r => setTimeout(r, 400));
      }
    } catch {
      st.textContent = 'The export could not be started.';
    }
    btn.disabled = false;
  };
}

function syncCustom(s) { $('#plcustom').hidden = s.printer !== 'custom'; }

export async function showPlanner(view, helpers) {
  h = helpers;
  const s = load();
  const ids = h.cartIds();
  if (!ids.length) {
    view.innerHTML = '<div class="empty">Your print list is empty. Add models or a whole kit, then open the planner to see how they fit on a plate.</div>';
    return;
  }
  const items = [];
  for (let i = 0; i < ids.length; i += 300) items.push(...await h.api('/api/summary?ids=' + ids.slice(i, i + 300).join(',')));
  if (!location.hash.startsWith('#/planner')) return;   // the user moved on while this was loading
  for (const id of Object.keys(s.qty)) if (!ids.includes(+id)) delete s.qty[id];   // a part added again later starts at one copy
  const groups = [...new Set(PRINTERS.map(p => p.group))];
  view.innerHTML = `<div class="plform">
    <label>Printer<select id="plprinter">${groups.map(g => `<optgroup label="${g}">${PRINTERS.filter(p => p.group === g).map(p => `<option value="${p.id}" ${p.id === s.printer ? 'selected' : ''}>${h.esc(p.name)}${p.ok ? '' : ' (check size)'}</option>`).join('')}</optgroup>`).join('')}<option value="custom" ${s.printer === 'custom' ? 'selected' : ''}>Custom size</option></select></label>
    <span id="plcustom" class="plcustom" hidden><label>X mm<input data-c="x" type="number" value="${s.custom.x}"></label><label>Y mm<input data-c="y" type="number" value="${s.custom.y}"></label><label>Z mm<input data-c="z" type="number" value="${s.custom.z}"></label></span>
    <label>Orientation<select id="plorient"><option value="stored" ${s.orient === 'stored' ? 'selected' : ''}>As stored in the file</option><option value="flat" ${s.orient === 'flat' ? 'selected' : ''}>Lying flat, lowest height</option><option value="up" ${s.orient === 'up' ? 'selected' : ''}>Standing up, most per plate</option></select></label>
    <label>Gap between parts (mm)<input id="plgap" type="number" min="0" step="0.5" value="${s.spacing}"></label>
    <label>Edge margin (mm)<input id="plmargin" type="number" min="0" step="0.5" value="${s.margin}"></label>
    <label>Extra height for supports and raft (mm)<input id="plz" type="number" min="0" value="${s.extraZ}"></label>
    <label>Layer height (mm)<input id="pllayer" type="number" step="0.01" min="0.01" value="${s.layer}"></label>
    <label>Seconds per layer<input id="plsec" type="number" step="0.5" min="0.5" value="${s.sec}"></label>
    <label>Resin price per kg<input id="plprice" type="number" min="0" value="${s.price}"></label>
    <label class="check"><input id="plfix" type="checkbox" ${s.fixes ? 'checked' : ''}> Use size fixes</label>
    <div class="actions"><button id="plexport" hidden>Export plates</button></div><div id="plstate" class="meta"></div></div>
    <details class="plitems"><summary>Parts and quantities (${items.length})</summary><div class="plqty">${items.map(m => `<label>${m.sha1 ? `<img loading="lazy" src="/thumb/${m.sha1}.webp" alt="">` : ''}<span>${h.esc(m.title || m.name)}</span><input type="number" min="0" data-q="${m.id}" max="${MAX_COPIES}" value="${copies(s, m)}" aria-label="Copies of ${h.esc(m.title || m.name)}"></label>`).join('')}</div></details>
    <div id="plresult"></div>`;
  syncCustom(s);
  const again = () => { Object.assign(s, sane(s)); save(s); render(view, items, s); };
  const bind = (id, key, num = true) => { $(id).onchange = e => { s[key] = e.target.value; again(); if (num) e.target.value = s[key]; }; };
  $('#plprinter').onchange = e => { s.printer = e.target.value; syncCustom(s); again(); };
  bind('#plorient', 'orient', false); bind('#plgap', 'spacing'); bind('#plmargin', 'margin'); bind('#plz', 'extraZ'); bind('#pllayer', 'layer'); bind('#plsec', 'sec'); bind('#plprice', 'price');
  $('#plfix').onchange = e => { s.fixes = e.target.checked; again(); };
  view.querySelectorAll('[data-c]').forEach(i => i.onchange = () => { s.custom[i.dataset.c] = i.value; again(); i.value = s.custom[i.dataset.c]; });
  view.querySelectorAll('[data-q]').forEach(i => i.onchange = () => { s.qty[i.dataset.q] = Math.min(MAX_COPIES, Math.round(atLeast(i.value, 0, 1))); i.value = s.qty[i.dataset.q]; again(); });
  render(view, items, s);
}
