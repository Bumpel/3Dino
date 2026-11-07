// Whole kit in 3D: every part in one scene, arranged by hand if the files do not line up, with sizes that stay linked.
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { TransformControls } from './vendor/TransformControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { OBJLoader } from './vendor/OBJLoader.js';
import { fetchBytes, coreBox } from './viewer.js';

const CLAY = 0xb9b4a9;
const COLORS = [0xd9a441, 0x5fa8d3, 0x7fb685, 0xd9705b, 0xa98bd6, 0x4fb3a5, 0xd6c35a, 0xc97fa8, 0x8b9bd6, 0xb5895a, 0x6fc7c7];
const HINT = 'Drag to orbit. Click a part to select it. W, E, R switch between move, rotate and size. Ctrl+Z undoes.';

let h = null;
let a = null;   // the live scene

const $ = s => document.querySelector(s);
const shown = () => a.parts.filter(p => p.on);
const noPrint = m => (m.tags || '').includes('do not print');

/** Light copies keep a scene of many parts within what a browser can draw. */
function liteFor(count) {
  const per = 6e6 / Math.max(count, 1);
  return [400000, 200000, 100000, 50000].find(n => n <= per) || 50000;
}

/** Supported copies repeat the plain parts, so they start hidden whenever plain ones exist. */
function startsOn(m, models) {
  const usable = models.filter(x => x.tris != null && !x.error && !noPrint(x));
  const meshes = usable.filter(x => x.kind === 'mesh');
  const pool = meshes.length ? meshes : usable;
  const plain = pool.filter(x => !/supported/i.test(x.support || ''));
  return (plain.length ? plain : pool).includes(m);
}

export function closeAssembly() {
  if (!a) return;
  flush();
  document.body.classList.remove('wide');
  cancelAnimationFrame(a.raf);
  a.ro.disconnect();
  a.tc.detach();
  a.tc.dispose();
  a.orbit.dispose();
  a.canvas.removeEventListener('pointerdown', a.down);
  a.canvas.removeEventListener('pointerup', a.up);
  window.removeEventListener('keydown', a.key);
  a.scene.traverse(o => {
    if (o.geometry) { o.geometry.dispose(); o.geometry.attributes = {}; o.geometry.index = null; }
    o.material?.dispose?.();
  });
  a.scene.clear();
  a.renderer.renderLists.dispose();
  a.renderer.dispose();
  a.renderer.forceContextLoss();
  a.renderer.domElement.remove();
  a = null;
}

const invalidate = () => { if (a) a.dirty = 2; };

function setup(stage) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x0a0c0f);
  stage.prepend(renderer.domElement);
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200000);
  camera.up.set(0, 0, 1);
  camera.position.set(150, -300, 150);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5), camera);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(2, 3, 4);
  camera.add(key);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = true;
  const grid = new THREE.GridHelper(1, 20, 0x3a414c, 0x232830);
  grid.rotation.x = Math.PI / 2;
  scene.add(grid);
  const root = new THREE.Group();   // Turn all rotates this, so parts that load later turn with the rest
  scene.add(root);
  const tc = new TransformControls(camera, canvas);
  tc.setSize(0.8);
  scene.add(tc.getHelper());
  const ro = new ResizeObserver(() => {
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    camera.aspect = stage.clientWidth / stage.clientHeight;
    camera.updateProjectionMatrix();
    invalidate();
  });
  ro.observe(stage);
  Object.assign(a, { renderer, scene, camera, orbit, tc, grid, root, ro, canvas, raf: 0, dirty: 2, sel: null, mode: 'translate' });
  tc.addEventListener('change', invalidate);
  orbit.addEventListener('change', invalidate);
  tc.addEventListener('mouseDown', () => {
    if (a.mode === 'scale') a.drag = new Map(a.parts.map(p => [p, { n: p.scale, s: p.holder?.scale.clone(), pos: p.holder?.position.clone() }]));
  });
  tc.addEventListener('objectChange', () => {
    if (a.mode !== 'scale' || !a.sel || !a.drag) return;
    const st = a.drag.get(a.sel), s = a.sel.holder.scale;
    const r = Math.max(0.02, Math.abs([s.x / st.s.x, s.y / st.s.y, s.z / st.s.z].reduce((b, x) => Math.abs(x - 1) > Math.abs(b - 1) ? x : b, 1)));
    for (const p of a.link ? a.parts : [a.sel]) {
      const b = a.drag.get(p);
      p.scale = b.n * r;
      if (!p.holder) continue;
      p.holder.scale.copy(b.s).multiplyScalar(r);
      if (a.link) p.holder.position.copy(b.pos).multiplyScalar(r);
    }
    showSize();
  });
  tc.addEventListener('dragging-changed', e => {
    orbit.enabled = !e.value;
    if (!e.value) { a.drag = null; record(); }
  });
  const ray = new THREE.Raycaster();
  const at = { x: 0, y: 0 };
  a.down = ev => { at.x = ev.clientX; at.y = ev.clientY; };
  a.up = ev => {
    if (Math.hypot(ev.clientX - at.x, ev.clientY - at.y) > 4 || tc.dragging) return;
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1), camera);
    const hit = ray.intersectObjects(shown().filter(p => p.holder).map(p => p.holder), true)[0];
    let o = hit?.object;
    while (o && !o.userData.part) o = o.parent;
    select(o?.userData.part || null);
  };
  canvas.addEventListener('pointerdown', a.down);
  canvas.addEventListener('pointerup', a.up);
  a.key = ev => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && /^[zy]$/i.test(ev.key)) {
      if (h.typing(document.activeElement)) return;
      ev.preventDefault();
      step(ev.key.toLowerCase() === 'y' || ev.shiftKey);
      return;
    }
    if (ev.ctrlKey || ev.metaKey || h.typing(document.activeElement)) return;
    const mode = { w: 'translate', e: 'rotate', r: 'scale' }[ev.key.toLowerCase()];
    if (mode) setMode(mode);
    if (ev.key === 'Escape') select(null);
  };
  window.addEventListener('keydown', a.key);
  const loop = () => {
    a.raf = requestAnimationFrame(loop);
    orbit.update();
    if (a.dirty > 0) { renderer.render(scene, camera); a.dirty--; }
  };
  loop();
}

function setMode(mode) {
  a.mode = mode;
  a.tc.setMode(mode);
  document.querySelectorAll('#asmtools [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  invalidate();
}

function select(p) {
  if (a.sel?.material) a.sel.material.emissive.set(0);
  a.sel = p?.holder ? p : null;
  if (a.sel) { a.tc.attach(a.sel.holder); a.sel.material.emissive.set(0x2a2110); } else a.tc.detach();
  document.querySelectorAll('.asmrow').forEach(r => r.classList.toggle('on', +r.dataset.id === a.sel?.m.id));
  $('#asmtools').hidden = !a.sel;
  if (a.sel) $('#asmname').textContent = a.sel.m.title || a.sel.m.name;
  showSize();
  invalidate();
}

function showSize() {
  const p = a.sel || shown()[0] || a.parts[0];
  const el = $('#asmsize');
  if (el && p && document.activeElement !== el) el.value = Math.round(p.scale * 1000) / 10;
}

async function loadPart(p) {
  if (p.holder || p.loading) return;
  p.loading = true;
  mark(p);
  try {
    const big = p.m.tris > a.lite && p.m.kind === 'mesh';
    const { buffer, fmt } = await fetchBytes(`/mesh/${p.m.id}${big ? `?lite=${a.lite}` : ''}`, () => { });
    if (!a) return;
    const material = new THREE.MeshStandardMaterial({ color: a.colors ? COLORS[p.index % COLORS.length] : CLAY, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide });
    const inner = new THREE.Group();
    if (fmt === '.obj') {
      const obj = new OBJLoader().parse(new TextDecoder().decode(buffer));
      obj.traverse(o => { if (o.isMesh) { o.geometry.rotateX(Math.PI / 2); o.geometry.computeVertexNormals(); o.material = material; } });
      inner.add(obj);
    } else {
      inner.add(new THREE.Mesh(new STLLoader().parse(buffer), material));
    }
    // Pivot on the part's centre so that rotating feels natural
    const c = new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3());
    if (![c.x, c.y, c.z].every(Number.isFinite)) c.set(0, 0, 0);
    inner.position.copy(c).negate();
    p.pivot = c;
    p.material = material;
    const holder = new THREE.Group();
    holder.userData.part = p;
    holder.add(inner);
    holder.visible = p.on;
    p.holder = holder;
    place(p);
    a.root.add(holder);
    holder.updateMatrixWorld(true);
  } catch {
    p.failed = true;
  }
  p.loading = false;
  mark(p);
  invalidate();
}

/** Where a freshly loaded part goes: its saved spot, or where its file puts it. */
function place(p) {
  if (p.matrix) {
    new THREE.Matrix4().fromArray(p.matrix).decompose(p.holder.position, p.holder.quaternion, p.holder.scale);
    return;
  }
  p.holder.position.copy(p.pivot).multiplyScalar(p.scale);
  p.holder.scale.setScalar(p.scale);
}

function mark(p) {
  const row = document.querySelector(`.asmrow[data-id="${p.m.id}"] small`);
  if (row) row.textContent = p.failed ? 'Could not load' : p.loading ? '…' : '';
}

/** Loads a few parts at a time, biggest first, so the shape of the vehicle shows up early. */
async function loadShown() {
  const todo = shown().filter(p => !p.holder && !p.loading && !p.failed).sort((x, y) => (y.m.bytes || 0) - (x.m.bytes || 0));
  if (!todo.length) return;
  const total = todo.length;
  let done = 0, next = 0;
  a.busy++;
  const state = $('#asmstate');
  const worker = async () => {
    while (a && next < todo.length) {
      await loadPart(todo[next++]);
      done++;
      if (a) state.textContent = `Loading parts: ${done} of ${total}`;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (!a) return;
  a.busy--;
  const bad = a.parts.filter(p => p.failed && p.on).length;
  state.textContent = bad ? `${bad} parts could not be loaded. They are marked in the list.` : '';
}

const stateOf = () => {
  const parts = {};
  for (const p of a.parts) {
    p.holder?.updateMatrix();
    parts[p.m.id] = { on: p.on, scale: p.scale, matrix: p.holder ? p.holder.matrix.toArray() : p.matrix || null };
  }
  const s = { parts, root: a.root.quaternion.toArray(), link: a.link };
  return { s, key: JSON.stringify(s) };
};

function record() {
  if (a.busy) return;
  const now = stateOf();
  if (now.key === a.last?.key) return;
  if (a.last) {
    a.past.push(a.last);
    if (a.past.length > 100) a.past.shift();
    a.future = [];
  }
  a.last = now;
  syncUndo();
  clearTimeout(a.saveTimer);
  a.saveTimer = setTimeout(flush, 700);
}

/** The arrangement saves itself, like the kitbash draft. */
function flush() {
  if (!a?.saveTimer) return;
  clearTimeout(a.saveTimer);
  a.saveTimer = 0;
  h.post('/api/assembly', { kit: a.kit.id, state: a.last.s }).catch(() => h.toast('The arrangement could not be saved.'));
}

function syncUndo() {
  $('#asmundo').disabled = !a.past.length;
  $('#asmredo').disabled = !a.future.length;
}

function apply(s) {
  a.root.quaternion.fromArray(s.root);
  for (const p of a.parts) {
    const t = s.parts[p.m.id];
    if (!t) continue;
    p.on = t.on;
    p.scale = t.scale;
    p.matrix = t.matrix;
    const box = document.querySelector(`.asmrow[data-id="${p.m.id}"] input`);
    if (box) box.checked = p.on;
    if (!p.holder) continue;
    p.holder.visible = p.on;
    place(p);
    p.holder.updateMatrixWorld(true);
  }
  a.link = s.link;
  $('#asmlink').checked = a.link;
}

async function step(redo) {
  if (a.busy || a.tc.dragging) return;
  const [from, to] = redo ? [a.future, a.past] : [a.past, a.future];
  const s = from.pop();
  if (!s) return h.toast(redo ? 'Nothing to redo' : 'Nothing to undo');
  to.push(a.last);
  const sel = a.sel;
  select(null);
  apply(s.s);
  await loadShown();
  if (!a) return;
  a.last = s;
  if (sel?.on) select(sel);
  syncUndo();
  showSize();
  invalidate();
  clearTimeout(a.saveTimer);
  a.saveTimer = setTimeout(flush, 700);
}

function frame() {
  const placed = shown().filter(p => p.holder);
  if (!placed.length) return;
  const { box } = coreBox(a.root);
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const rad = size.length() / 2 || 10;
  const d = rad / Math.sin(THREE.MathUtils.degToRad(15)) * 1.1;
  a.camera.position.copy(c).addScaledVector(new THREE.Vector3(0.5, -0.8, 0.35).normalize(), d);
  a.camera.near = rad / 100;
  a.camera.far = d + rad * 30;
  a.camera.updateProjectionMatrix();
  a.orbit.target.copy(c);
  a.orbit.update();
  const w = Math.max(size.x, size.y) * 1.5;
  a.grid.scale.set(w, 1, w);
  a.grid.position.set(c.x, c.y, box.min.z);
  invalidate();
}

/** Each part back to where its own file puts it. */
function layoutFiles() {
  for (const p of a.parts) {
    p.matrix = null;
    if (!p.holder) continue;
    p.holder.quaternion.identity();
    place(p);
  }
  a.root.quaternion.identity();
}

/** Parts next to each other in rows, for kits whose files all sit on the same spot. */
function layoutSide() {
  const q = a.root.quaternion.clone();
  a.root.quaternion.identity();
  a.root.updateMatrixWorld(true);
  const items = shown().filter(p => p.holder).map(p => ({ p, b: new THREE.Box3().setFromObject(p.holder) }));
  items.sort((x, y) => y.b.getSize(new THREE.Vector3()).y - x.b.getSize(new THREE.Vector3()).y);
  const sizes = items.map(i => i.b.getSize(new THREE.Vector3()));
  const gap = 6 * (items[0]?.p.scale || 1);
  const width = Math.sqrt(sizes.reduce((t, s) => t + (s.x + gap) * (s.y + gap), 0)) * 1.25;
  let x = 0, y = 0, row = 0;
  items.forEach(({ p, b }, i) => {
    const s = sizes[i];
    if (x > 0 && x + s.x > width) { x = 0; y += row + gap; row = 0; }
    const c = b.getCenter(new THREE.Vector3());
    p.holder.position.add(new THREE.Vector3(x + s.x / 2 - c.x, y + s.y / 2 - c.y, -b.min.z));
    p.holder.updateMatrixWorld(true);
    x += s.x + gap;
    row = Math.max(row, s.y);
  });
  a.root.quaternion.copy(q);
  a.root.updateMatrixWorld(true);
}

/** Kits made for printing often keep every part on the same spot, which would show as one lump. */
function isStacked() {
  const pts = shown().filter(p => p.holder).map(p => p.pivot);
  if (pts.length < 3) return false;
  const near = pts.filter(c => Math.hypot(c.x, c.y) < 12).length;
  return near / pts.length >= 0.5;
}

function setSize(pct) {
  const p = a.sel || shown()[0];
  if (!p || !(pct > 0)) return;
  const r = pct / 100 / p.scale;
  for (const x of a.link ? a.parts : [p]) {
    x.scale *= r;
    if (!x.holder) {
      if (x.matrix) x.matrix = new THREE.Matrix4().fromArray(x.matrix).premultiply(new THREE.Matrix4().makeScale(r, r, r)).toArray();
      continue;
    }
    x.holder.scale.multiplyScalar(r);
    if (a.link) x.holder.position.multiplyScalar(r);
    x.holder.updateMatrixWorld(true);
  }
  record();
  frame();
}

function listHtml(models) {
  const dirs = new Map();
  for (const p of a.parts) { const d = p.m.dir || ''; if (!dirs.has(d)) dirs.set(d, []); dirs.get(d).push(p); }
  return [...dirs].map(([d, ps]) => `${dirs.size > 1 ? `<h4>${h.esc(d.split('/').pop() || 'Top level')}</h4>` : ''}${ps.map(p => `<label class="asmrow" data-id="${p.m.id}">
    <input type="checkbox" ${p.on ? 'checked' : ''} aria-label="Show ${h.esc(p.m.title || p.m.name)}">
    ${p.m.sha1 ? `<img loading="lazy" src="/thumb/${p.m.sha1}.webp" alt="">` : ''}<span>${h.esc(p.m.title || p.m.name)}</span><small></small></label>`).join('')}`).join('');
}

export async function showAssembly(view, helpers, kitId) {
  closeAssembly();
  h = helpers;
  const k = await h.api('/api/kit/' + kitId);
  const saved = await h.api('/api/assembly/' + kitId);
  const models = k.models.filter(m => m.tris != null && !m.error);
  a = { kit: k, parts: [], past: [], future: [], last: null, busy: 1, link: saved?.link ?? true, colors: false, saveTimer: 0 };
  a.parts = models.map((m, index) => {
    const t = saved?.parts?.[m.id];
    return { m, index, on: t ? t.on : startsOn(m, models), scale: t?.scale ?? (m.scale_factor || 1), matrix: t?.matrix || null, holder: null };
  });
  a.lite = liteFor(a.parts.filter(p => p.on).length);
  view.innerHTML = `<div class="asm">
    <div class="asmleft">
      <button class="back" id="asmback">← Back to kit</button>
      <div class="asmbtns"><button data-show="all">All</button><button data-show="none">None</button><button data-show="plain" title="Leave out supported copies">No supports</button></div>
      <div id="asmlist">${listHtml(models)}</div>
    </div>
    <div class="asmmain">
      <div class="asmtop">
        <button id="asmfiles" title="Each part where its file puts it">As in the files</button>
        <button id="asmside" title="Parts next to each other">Side by side</button>
        <span>Turn all</span><button data-turn="x">X</button><button data-turn="y">Y</button><button data-turn="z">Z</button>
        <button id="asmframe">Reset view</button>
        <button id="asmcolor">Colour parts</button>
        <button id="asmundo" title="Ctrl+Z" disabled>Undo</button><button id="asmredo" title="Ctrl+Y" disabled>Redo</button>
        <label>Size <input id="asmsize" type="number" min="1" max="2000" step="1" aria-label="Size in percent">%</label>
        <label class="check" title="Changing the size of one part changes every part of this kit by the same amount, shown or not"><input id="asmlink" type="checkbox" ${a.link ? 'checked' : ''}> Keep all parts the same size</label>
        <button id="asmprint" title="Export and the plate planner use these sizes when size fixes are ticked">Use these sizes for printing</button>
        <button id="asmcart">Add shown parts to print list</button>
      </div>
      <div id="stage" class="kbstage">
        <div id="asmtools" hidden><b id="asmname"></b><button data-mode="translate" class="on" title="Shortcut W">Move</button><button data-mode="rotate" title="Shortcut E">Rotate</button><button data-mode="scale" title="Shortcut R">Size</button></div>
        <div id="asmhint">${HINT}</div>
      </div>
      <div id="asmstate"></div>
    </div></div>`;
  try {
    setup($('#stage'));
  } catch {
    $('#asmstate').textContent = '3D is not available in this browser right now. Reload the page, or check that hardware acceleration is on.';
    a = null;
    return;
  }
  const me = a;
  if (saved?.root) a.root.quaternion.fromArray(saved.root);
  showSize();
  $('#asmback').onclick = () => { location.hash = '#/kit/' + kitId; };
  $('#asmlist').onclick = e => {
    const row = e.target.closest('.asmrow');
    if (!row) return;
    const p = a.parts.find(x => x.m.id === +row.dataset.id);
    if (e.target.matches('input')) return;
    e.preventDefault();
    if (p.holder && p.on) select(p);
  };
  const show = async () => {
    for (const p of a.parts) if (p.holder) p.holder.visible = p.on;
    if (a.sel && !a.sel.on) select(null);
    await loadShown();
    if (a) { record(); invalidate(); }
  };
  $('#asmlist').onchange = e => {
    if (!e.target.matches('input')) return;
    a.parts.find(x => x.m.id === +e.target.closest('.asmrow').dataset.id).on = e.target.checked;
    show();
  };
  document.querySelector('.asmbtns').onclick = e => {
    const how = e.target.dataset.show;
    if (!how) return;
    for (const p of a.parts) p.on = how === 'all' || (how === 'plain' && !/supported/i.test(p.m.support || ''));
    document.querySelectorAll('.asmrow').forEach(r => { r.querySelector('input').checked = a.parts.find(x => x.m.id === +r.dataset.id).on; });
    show();
  };
  $('#asmtools').onclick = e => { if (e.target.dataset.mode) setMode(e.target.dataset.mode); };
  $('#asmfiles').onclick = () => { select(null); layoutFiles(); record(); frame(); $('#asmstate').textContent = ''; };
  $('#asmside').onclick = () => { select(null); layoutSide(); record(); frame(); $('#asmstate').textContent = ''; };
  $('#asmframe').onclick = frame;
  document.querySelector('.asmtop').addEventListener('click', e => {
    const axis = e.target.dataset?.turn;
    if (!axis) return;
    a.root.rotateOnWorldAxis({ x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[axis], Math.PI / 2);
    record();
    frame();
  });
  $('#asmcolor').onclick = e => {
    a.colors = !a.colors;
    e.target.classList.toggle('on', a.colors);
    for (const p of a.parts) p.material?.color.set(a.colors ? COLORS[p.index % COLORS.length] : CLAY);
    invalidate();
  };
  $('#asmundo').onclick = () => step(false);
  $('#asmredo').onclick = () => step(true);
  $('#asmsize').onchange = e => setSize(+e.target.value);
  $('#asmlink').onchange = e => { a.link = e.target.checked; record(); };
  $('#asmprint').onclick = async () => {
    await h.post('/api/userscale', { items: a.parts.map(p => ({ id: p.m.id, factor: p.scale })) });
    $('#asmstate').textContent = 'Saved. Tick "Apply size fixes" when you export, and the size fixes box in the plate planner.';
  };
  $('#asmcart').onclick = () => {
    const ids = shown().map(p => p.m.id);
    h.addToCart(ids);
    $('#asmstate').textContent = `${ids.length} parts added to the print list.`;
  };
  if (!a.parts.length) { $('#asmstate').textContent = 'This kit has no parts that can be shown in 3D.'; a.busy = 0; return; }
  await loadShown();
  if (a !== me) return;
  if (!saved && isStacked()) {
    layoutSide();
    $('#asmstate').textContent = 'The files of this kit all sit on the same spot, so the parts are shown side by side. Move them together by hand if you like.';
  }
  frame();
  a.busy = 0;
  a.last = stateOf();
  syncUndo();
}
