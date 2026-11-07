import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { TransformControls } from './vendor/TransformControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { OBJLoader } from './vendor/OBJLoader.js';
import { fetchBytes } from './viewer.js';

// Models face -Y with Z up, so a figure's right side is at -X.
const SLOTS = [
  ['base', 'Base', 'Base'], ['legs', 'Legs', 'Legs'], ['torso', 'Torso', 'Torso'], ['head', 'Head', 'Head'],
  ['backpack', 'Backpack', 'Backpack'], ['armR', 'Right arm', 'Arm'], ['armL', 'Left arm', 'Arm'],
  ['padR', 'Right shoulder pad', 'Shoulder pad'], ['padL', 'Left shoulder pad', 'Shoulder pad'],
  ['weapon', 'Weapon', 'Weapon'], ['extra1', 'Extra part', ''], ['extra2', 'Extra part', ''], ['extra3', 'Extra part', ''],
];
const ORDER = ['base', 'legs', 'torso', 'head', 'backpack', 'armR', 'armL', 'padR', 'padL', 'weapon'];
const COLORS = { base: 0x8a8f98, legs: 0x5fa8d3, torso: 0xd9a441, head: 0xd9705b, backpack: 0x7fb685, armR: 0xa98bd6, armL: 0x8b9bd6, padR: 0x4fb3a5, padL: 0x6fc7c7, weapon: 0xc97fa8, extra1: 0xd6c35a, extra2: 0xb5895a, extra3: 0xc4c4b0 };
const CLAY = 0xb9b4a9;
const DRAFT = 'kitbash-draft';

let h = null;      // helpers from the app
let w = null;      // the live 3D world
let kb = { name: 'My kitbash', listId: null, parts: [] };
let hist = { past: [], future: [], last: null, busy: 0 };   // busy: a change in several steps is under way

const store = {
  get() { try { return JSON.parse(localStorage.getItem(DRAFT)); } catch { return null; } },
  set(v) { try { localStorage.setItem(DRAFT, JSON.stringify(v)); } catch { } },
};

function writeDraft() {
  store.set({ name: kb.name, listId: kb.listId, parts: kb.parts.map(p => ({ slot: p.slot, id: p.id, auto: p.auto, matrix: matrixOf(p) })) });
}

// Every finished action ends in saveDraft, so comparing states here gives one undo step per action.
function saveDraft() {
  writeDraft();
  if (hist.busy || !w) return;
  const now = stateOf();
  if (now.key === hist.last?.key) return;
  if (hist.last) {
    hist.past.push(hist.last);
    if (hist.past.length > 100) hist.past.shift();
    hist.future = [];
  }
  hist.last = now;
  syncUndo();
}

function stateOf() {
  const parts = kb.parts.map(p => ({ slot: p.slot, id: p.id, auto: !!p.auto, matrix: matrixOf(p), info: p.info })).sort((a, b) => a.slot < b.slot ? -1 : 1);
  return { parts, key: JSON.stringify(parts.map(({ info, ...rest }) => rest)) };
}

function syncUndo() {
  const u = document.querySelector('#kbundo'), r = document.querySelector('#kbredo');
  if (u) u.disabled = !hist.past.length;
  if (r) r.disabled = !hist.future.length;
}

/** Puts the build back as it was. Parts that stayed keep their mesh, only removed ones load again. */
async function restore(s) {
  hist.busy++;
  const was = w.sel?.slot;
  select(null);
  for (const p of [...kb.parts]) {
    if (s.parts.some(t => t.slot === p.slot && t.id === p.id)) continue;
    dropMesh(p);
    kb.parts = kb.parts.filter(x => x !== p);
  }
  const fresh = [];
  for (const t of s.parts) {
    const p = part(t.slot);
    if (!p) { fresh.push({ ...t }); continue; }
    p.auto = t.auto;
    p.matrix = t.matrix;
    if (p.holder && t.matrix) {
      new THREE.Matrix4().fromArray(t.matrix).decompose(p.holder.position, p.holder.quaternion, p.holder.scale);
      p.holder.updateMatrixWorld(true);
    }
  }
  kb.parts.push(...fresh);
  if (s.keep) {
    Object.assign(kb, s.keep);
    document.querySelector('#kbname').value = kb.name;
  }
  renderPanel();
  await Promise.all(fresh.map(p => loadPart(p).catch(() => { })));
  hist.busy--;
  if (!w) return;
  select(part(was)?.holder ? was : null);
  writeDraft();
  hist.last = stateOf();
  syncUndo();
  invalidate();
}

async function stepHistory(redo) {
  if (hist.busy || !w || w.tc.dragging) return;
  const [from, to] = redo ? [hist.future, hist.past] : [hist.past, hist.future];
  const s = from.pop();
  if (!s) return h.toast(redo ? 'Nothing to redo' : 'Nothing to undo');
  const cur = hist.last;
  if (s.keep) cur.keep = { name: kb.name, listId: kb.listId };
  to.push(cur);
  await restore(s);
}
const matrixOf = p => { if (!p.holder) return p.matrix; p.holder.updateMatrix(); return p.holder.matrix.toArray(); };
const slotOf = s => SLOTS.find(x => x[0] === s);
const part = s => kb.parts.find(p => p.slot === s);
const boxOf = p => new THREE.Box3().setFromObject(p.holder);

/** Put a model into the current kitbash, choosing the slot from its part type. */
export function addToKitbash(m) {
  const d = store.get() || { name: 'My kitbash', listId: null, parts: [] };
  const taken = s => d.parts.some(p => p.slot === s);
  const map = { Base: ['base'], Legs: ['legs'], Torso: ['torso'], 'Full model': ['torso'], Head: ['head'], Backpack: ['backpack'], Arm: ['armR', 'armL'], Hand: ['armR', 'armL'], 'Shoulder pad': ['padR', 'padL'], Weapon: ['weapon'] };
  const options = [...(map[m.part] || []), 'extra1', 'extra2', 'extra3'];
  const slot = options.find(s => !taken(s)) || options[0];
  d.parts = d.parts.filter(p => p.slot !== slot);
  d.parts.push({ slot, id: m.id, auto: true, matrix: null });
  store.set(d);
}

export function closeKitbash() {
  if (!w) return;
  saveDraft();
  cancelAnimationFrame(w.raf);
  w.ro.disconnect();
  w.tc.detach();
  w.tc.dispose();
  w.orbit.dispose();
  w.canvas.removeEventListener('pointerdown', w.down);
  w.canvas.removeEventListener('pointerup', w.up);
  window.removeEventListener('keydown', w.key);
  for (const p of kb.parts) dropMesh(p);
  w.scene.clear();
  w.renderer.renderLists.dispose();
  w.renderer.dispose();
  w.renderer.forceContextLoss();
  w.renderer.domElement.remove();
  w = null;
}

function dropMesh(p) {
  p.holder?.traverse(o => {
    if (o.geometry) { o.geometry.dispose(); o.geometry.attributes = {}; o.geometry.index = null; }
    o.material?.dispose?.();
  });
  p.holder?.parent?.remove(p.holder);
  p.holder = null;
}

function invalidate() { if (w) w.dirty = 2; }

function setupWorld(stage) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x0a0c0f);
  stage.prepend(renderer.domElement);
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100000);
  camera.up.set(0, 0, 1);
  camera.position.set(45, -130, 55);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5), camera);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(2, 3, 4);
  camera.add(key);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enableDamping = true;
  orbit.target.set(0, 0, 25);
  const grid = new THREE.GridHelper(120, 24, 0x3a414c, 0x232830);
  grid.rotation.x = Math.PI / 2;
  scene.add(grid);
  const tc = new TransformControls(camera, canvas);
  tc.setSize(0.8);
  scene.add(tc.getHelper());
  tc.addEventListener('dragging-changed', e => {
    orbit.enabled = !e.value;
    if (!e.value && w?.sel) { w.sel.auto = false; saveDraft(); renderPanel(); }
  });
  tc.addEventListener('change', invalidate);
  tc.addEventListener('objectChange', () => updateSizeLabel());
  orbit.addEventListener('change', invalidate);
  const ro = new ResizeObserver(() => {
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    camera.aspect = stage.clientWidth / stage.clientHeight;
    camera.updateProjectionMatrix();
    invalidate();
  });
  ro.observe(stage);
  w = { renderer, scene, camera, orbit, tc, grid, ro, canvas, raf: 0, dirty: 2, sel: null, colors: true, surface: false };
  const ray = new THREE.Raycaster();
  const at = { x: 0, y: 0 };
  const pick = (ev, only) => {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1), camera);
    const hits = ray.intersectObjects((only || kb.parts.filter(p => p.holder && (!w.surface || p !== w.sel))).map(p => p.holder), true);
    return hits[0] || null;
  };
  w.down = ev => { at.x = ev.clientX; at.y = ev.clientY; };
  w.up = ev => {
    if (Math.hypot(ev.clientX - at.x, ev.clientY - at.y) > 4 || w.tc.dragging) return;
    if (w.snap) {
      const target = w.snap.from ? kb.parts.filter(p => p.holder && p !== w.sel) : [w.sel];
      const got = pick(ev, target);
      if (got) snapClick(got);
      return;
    }
    const hit = pick(ev);
    if (w.surface && w.sel && hit) {
      w.sel.holder.position.copy(hit.point);
      w.sel.auto = false;
      w.surface = false;
      saveDraft();
      renderPanel();
      invalidate();
      return;
    }
    if (hit) { let o = hit.object; while (o && !o.userData.slot) o = o.parent; if (o) select(o.userData.slot); } else select(null);
  };
  canvas.addEventListener('pointerdown', w.down);
  canvas.addEventListener('pointerup', w.up);
  w.key = ev => {
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && /^[zy]$/i.test(ev.key)) {
      if (h.typing(document.activeElement) || document.querySelector('#kbpick')) return;
      ev.preventDefault();
      stepHistory(ev.key.toLowerCase() === 'y' || ev.shiftKey);
      return;
    }
    if (ev.ctrlKey || ev.metaKey) return;
    if (/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    const mode = { w: 'translate', e: 'rotate', r: 'scale' }[ev.key.toLowerCase()];
    if (mode) { setMode(mode); renderPanel(); }
    if (ev.key === 'Escape') select(null);
  };
  window.addEventListener('keydown', w.key);
  const loop = () => {
    w.raf = requestAnimationFrame(loop);
    orbit.update();
    if (w.dirty > 0) { renderer.render(scene, camera); w.dirty--; }
  };
  loop();
}

/** Where a click landed, snapped to a detected flat connection face of the part if one is close. */
function contact(hit) {
  let o = hit.object;
  while (o && !o.userData.slot) o = o.parent;
  const p = part(o.userData.slot);
  const local = hit.object.worldToLocal(hit.point.clone());
  const near = (p.sockets || []).map(s => ({ s, d: local.distanceTo(new THREE.Vector3(...s.c)) })).filter(x => x.d < Math.max(x.s.r * 1.4, 0.5)).sort((a, b) => a.d - b.d)[0];
  const point = near ? hit.object.localToWorld(new THREE.Vector3(...near.s.c)) : hit.point.clone();
  const normal = (near ? new THREE.Vector3(...near.s.n) : hit.face.normal.clone()).transformDirection(hit.object.matrixWorld).normalize();
  return { point, normal, snapped: !!near };
}

function marker(pos) {
  const size = w.camera.position.distanceTo(pos) * 0.006;
  const m = new THREE.Mesh(new THREE.SphereGeometry(size, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd54a, depthTest: false }));
  m.renderOrder = 5;
  m.position.copy(pos);
  w.scene.add(m);
  return m;
}

function snapHint(text) { const el = document.querySelector('#kbhint'); if (el) el.textContent = text; }

function endSnap() {
  w.snap?.dot?.removeFromParent();
  w.snap = null;
  w.tc.enabled = true;
  snapHint('Drag to orbit. Click a part to select it. W, E, R switch between move, rotate and size. Ctrl+Z undoes.');
  invalidate();
}

function snapClick(hit) {
  const c = contact(hit);
  if (!w.snap.from) {
    w.snap.from = c;
    w.snap.dot = marker(c.point);
    snapHint(`Now click the spot on another part where it should connect.${c.snapped ? ' Snapped to a flat connection face.' : ''}`);
    invalidate();
    return;
  }
  const h0 = w.sel.holder, { from } = w.snap;
  const q = new THREE.Quaternion().setFromUnitVectors(from.normal, c.normal.clone().negate());
  h0.quaternion.premultiply(q);
  const moved = from.point.clone().sub(h0.position).applyQuaternion(q).add(h0.position);
  h0.position.add(c.point.clone().sub(moved));
  h0.updateMatrixWorld(true);
  w.sel.auto = false;
  endSnap();
  saveDraft();
  renderPanel();
}

async function startSnap() {
  if (w.snap) return endSnap();
  w.snap = {};
  w.surface = false;
  w.tc.enabled = false;  // the handles must not catch the clicks
  snapHint('Finding connection faces…');
  await Promise.all(kb.parts.filter(p => p.holder && !p.sockets).map(async p => { try { p.sockets = await h.api('/api/sockets/' + p.id); } catch { p.sockets = []; } }));
  if (w?.snap) snapHint(`Click the contact spot on ${slotOf(w.sel.slot)[1].toLowerCase()}, for example its peg or flat end.`);
}

function setMode(mode) { w.tc.setMode(mode); w.mode = mode; invalidate(); }

async function loadPart(p) {
  const { buffer, fmt } = await fetchBytes('/mesh/' + p.id, () => { });
  if (!w) return;
  const color = w.colors ? COLORS[p.slot] : CLAY;
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide });
  const inner = new THREE.Group();
  if (fmt === '.obj') {
    const root = new OBJLoader().parse(new TextDecoder().decode(buffer));
    root.traverse(o => { if (o.isMesh) { o.geometry.rotateX(Math.PI / 2); o.geometry.computeVertexNormals(); o.material = material; } });
    inner.add(root);
  } else {
    inner.add(new THREE.Mesh(new STLLoader().parse(buffer), material));
  }
  p.material = material;
  // Pivot on the part's centre so that rotating feels natural. The saved matrix still maps original coordinates.
  const c = new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3());
  inner.position.copy(c).negate();
  p.pivot = c;
  const holder = new THREE.Group();
  holder.userData.slot = p.slot;
  holder.add(inner);
  p.holder = holder;
  w.scene.add(holder);
  if (p.matrix) {
    new THREE.Matrix4().fromArray(p.matrix).decompose(holder.position, holder.quaternion, holder.scale);
  } else {
    const s = p.info?.scale_factor || 1;
    holder.scale.setScalar(s);
  }
  holder.updateMatrixWorld(true);
}

function moveTo(p, t) {
  const b = boxOf(p), d = new THREE.Vector3();
  const c = b.getCenter(new THREE.Vector3());
  if (t.cx != null) d.x = t.cx - c.x;
  if (t.cy != null) d.y = t.cy - c.y;
  if (t.cz != null) d.z = t.cz - c.z;
  if (t.minX != null) d.x = t.minX - b.min.x;
  if (t.maxX != null) d.x = t.maxX - b.max.x;
  if (t.minY != null) d.y = t.minY - b.min.y;
  if (t.maxY != null) d.y = t.maxY - b.max.y;
  if (t.minZ != null) d.z = t.minZ - b.min.z;
  if (t.maxZ != null) d.z = t.maxZ - b.max.z;
  p.holder.position.add(d);
  p.holder.updateMatrixWorld(true);
}

// Longest side of a part as a share of the figure's height. Parts far from this come from a kit of another scale.
const SHARE = { head: 0.24, backpack: 0.42, armR: 0.55, armL: 0.55, padR: 0.36, padL: 0.36, weapon: 0.6 };

function fitSize(p, legs, torso) {
  const share = SHARE[p.slot];
  if (!share || !torso) return;
  const own = p.info?.scale_factor || 1;
  p.holder.scale.setScalar(own);
  p.holder.updateMatrixWorld(true);
  // Parts of one kit are already made for each other
  const kits = [part('torso'), part('legs')].map(x => x?.info?.kit_id);
  if (kits.includes(p.info?.kit_id)) return;
  const th = torso.max.z - torso.min.z;
  const figure = legs ? th * 0.82 + legs.max.z - legs.min.z : Math.max(th, (torso.max.x - torso.min.x) * 2);
  const s = boxOf(p).getSize(new THREE.Vector3());
  const ratio = figure * share / Math.max(s.x, s.y, s.z);
  if (ratio < 0.6 || ratio > 1.6) {
    p.holder.scale.setScalar(own * ratio);
    p.holder.updateMatrixWorld(true);
  }
}

/** Rough placement from bounding boxes, in build order. Parts the user moved stay where they are. */
function layout() {
  for (const slot of ORDER) {
    const p = part(slot);
    if (!p?.holder || !p.auto) continue;
    const base = part('base')?.holder ? boxOf(part('base')) : null;
    const legs = part('legs')?.holder ? boxOf(part('legs')) : null;
    const torso = part('torso')?.holder ? boxOf(part('torso')) : null;
    fitSize(p, legs, torso);
    const b = boxOf(p), size = b.getSize(new THREE.Vector3());
    const ground = base ? base.max.z - 0.5 : 0;
    const tc = torso?.getCenter(new THREE.Vector3()), ts = torso?.getSize(new THREE.Vector3());
    if (slot === 'base') moveTo(p, { cx: 0, cy: 0, minZ: 0 });
    if (slot === 'legs') moveTo(p, { cx: 0, cy: 0, minZ: ground });
    if (slot === 'torso') {
      if (legs) { const lc = legs.getCenter(new THREE.Vector3()); moveTo(p, { cx: lc.x, cy: lc.y, minZ: legs.max.z - size.z * 0.18 }); } else moveTo(p, { cx: 0, cy: 0, minZ: ground });
    }
    if (!torso) { if (slot !== 'base' && slot !== 'legs' && slot !== 'torso') moveTo(p, { cx: 0, cy: 0, minZ: ground }); continue; }
    if (slot === 'head') moveTo(p, { cx: tc.x, cy: tc.y - ts.y * 0.08, minZ: torso.max.z - size.z * 0.45 });
    if (slot === 'backpack') moveTo(p, { cx: tc.x, minY: torso.max.y - size.y * 0.35, cz: torso.max.z - ts.z * 0.4 });
    if (slot === 'armR') moveTo(p, { maxX: torso.min.x + size.x * 0.3, cy: tc.y, maxZ: torso.max.z + ts.z * 0.02 });
    if (slot === 'armL') moveTo(p, { minX: torso.max.x - size.x * 0.3, cy: tc.y, maxZ: torso.max.z + ts.z * 0.02 });
    if (slot === 'padR') moveTo(p, { maxX: torso.min.x + size.x * 0.25, cy: tc.y, maxZ: torso.max.z + size.z * 0.15 });
    if (slot === 'padL') moveTo(p, { minX: torso.max.x - size.x * 0.25, cy: tc.y, maxZ: torso.max.z + size.z * 0.15 });
    if (slot === 'weapon') { const arm = part('armR')?.holder ? boxOf(part('armR')) : torso; moveTo(p, { cx: arm.min.x, maxY: arm.min.y, cz: arm.min.z + (arm.max.z - arm.min.z) * 0.2 }); }
  }
  invalidate();
}

function frame() {
  const placed = kb.parts.filter(p => p.holder);
  if (!placed.length) return;
  const b = new THREE.Box3();
  placed.forEach(p => b.union(boxOf(p)));
  const c = b.getCenter(new THREE.Vector3()), rad = b.getSize(new THREE.Vector3()).length() / 2 || 10;
  const d = rad / Math.sin(THREE.MathUtils.degToRad(15)) * 1.15;
  w.camera.position.copy(c).addScaledVector(new THREE.Vector3(0.45, -0.85, 0.28).normalize(), d);
  w.camera.near = rad / 100;
  w.camera.far = d + rad * 30;
  w.camera.updateProjectionMatrix();
  w.orbit.target.copy(c);
  w.orbit.update();
  invalidate();
}

function select(slot) {
  if (w.snap) endSnap();
  if (w.sel?.material) w.sel.material.emissive.set(0);
  w.sel = slot ? part(slot) : null;
  w.surface = false;
  if (w.sel?.holder) { w.tc.attach(w.sel.holder); w.sel.material.emissive.set(0x2a2110); } else w.tc.detach();
  renderPanel();
  invalidate();
}

function updateSizeLabel() {
  const el = document.querySelector('#kbsize');
  if (el && w?.sel?.holder) {
    const s = w.sel.holder.scale;
    el.textContent = `${Math.round(Math.abs(s.x) * 100)}%`;
  }
}

function renderPanel() {
  const panel = document.querySelector('#kbslots');
  if (!panel) return;
  panel.innerHTML = SLOTS.map(([id, label]) => {
    const p = part(id);
    const name = p ? (p.info?.title || p.info?.name || 'Loading…') : '';
    return `<div class="kbslot ${p ? 'full' : ''} ${w?.sel?.slot === id ? 'on' : ''}" data-slot="${id}">
      ${p?.info?.sha1 ? `<img src="/thumb/${p.info.sha1}.webp" alt="">` : '<span class="kbdot">+</span>'}
      <span class="kbtxt"><b>${label}</b>${p ? `<small>${h.esc(name)}</small>` : ''}</span>
      ${p ? `<button class="ghost" data-remove="${id}" aria-label="Remove ${label}">✕</button>` : ''}</div>`;
  }).join('');
  const t = document.querySelector('#kbtools');
  if (t) {
    const s = w?.sel;
    t.hidden = !s;
    if (s) {
      t.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === (w.mode || 'translate')));
      t.querySelector('[data-act=surface]').classList.toggle('on', w.surface);
      t.querySelector('[data-act=snap]').classList.toggle('on', !!w.snap);
      t.querySelector('#kbsel').textContent = slotOf(s.slot)[1];
      updateSizeLabel();
    }
  }
  const n = document.querySelector('#kbcount');
  if (n) n.textContent = kb.parts.length ? `${kb.parts.length} ${kb.parts.length === 1 ? 'part' : 'parts'}` : 'Pick parts on the left to start';
}

async function fill(slot, m) {
  const mine = hist;   // leaving the page starts a new history
  mine.busy++;
  try {
    const old = part(slot);
    if (old) { if (w.sel === old) { w.tc.detach(); w.sel = null; } dropMesh(old); kb.parts = kb.parts.filter(p => p !== old); }
    const p = { slot, id: m.id, info: m, auto: true, matrix: null };
    kb.parts.push(p);
    renderPanel();
    try {
      await loadPart(p);
    } catch {
      kb.parts = kb.parts.filter(x => x !== p);
      renderPanel();
      h.toast(`${m.title || m.name} could not be loaded.`);
      return;
    }
    layout();
    select(slot);
    frame();
  } finally {
    mine.busy--;
  }
  if (hist === mine) saveDraft();
}

function picker(slot) {
  const [, label, kind] = slotOf(slot);
  const el = document.createElement('div');
  el.id = 'kbpick';
  el.innerHTML = `<div class="kbpickbox"><div class="kbpickhead"><h2>${label}</h2>
    <input id="kbq" type="search" placeholder="Search, for example night lords" autocomplete="off">
    <select id="kbpart"><option value="">All part types</option>${h.parts.map(x => `<option ${x === kind ? 'selected' : ''}>${x}</option>`).join('')}</select>
    <button class="ghost" id="kbclose" aria-label="Close">✕</button></div>
    <div id="kbsug"></div><div id="kbgrid" class="grid"></div><button id="kbmore" class="more" hidden>Show more</button></div>`;
  document.body.append(el);
  const partner = { armL: 'armR', armR: 'armL', padL: 'padR', padR: 'padL' }[slot];
  if (kind && (part('torso') || part('legs') || (partner && part(partner)))) {
    const sp = new URLSearchParams({ part: kind });
    if (part('torso')) sp.set('body', part('torso').id);
    if (part('legs')) sp.set('legs', part('legs').id);
    if (partner && part(partner)) sp.set('other', part(partner).id);
    h.api('/api/suggest?' + sp).then(items => {
      if (!items.length || !el.isConnected) return;
      el._items = { ...(el._items || {}), ...Object.fromEntries(items.map(m => [m.id, m])) };
      el.querySelector('#kbsug').innerHTML = `<h3 class="dir">Suggested for this build</h3><div class="grid">${items.slice(0, 12).map(m => `<div class="card" data-kbpick="${m.id}"><img loading="lazy" src="/thumb/${m.sha1}.webp" alt=""><div class="t">${h.esc(m.title || m.name)}</div><div class="s">${h.esc(m.why)}</div></div>`).join('')}</div><h3 class="dir">Everything</h3>`;
    });
  }
  let off = 0, total = 0;
  const load = async reset => {
    if (reset) { off = 0; el.querySelector('#kbgrid').innerHTML = ''; }
    const p = new URLSearchParams({ limit: 60, offset: off, printable: 1 });
    const q = el.querySelector('#kbq').value.trim(), part = el.querySelector('#kbpart').value;
    if (q) p.set('q', q);
    if (part) p.set('part', part);
    const d = await h.api('/api/models?' + p);
    total = d.total;
    off += d.items.length;
    el.querySelector('#kbgrid').insertAdjacentHTML('beforeend', d.items.map(m => `<div class="card" data-kbpick="${m.id}">
      ${m.sha1 ? `<img loading="lazy" src="/thumb/${m.sha1}.webp" alt="">` : '<div class="noimg">No preview</div>'}
      <div class="t">${h.esc(m.title || m.name)}</div><div class="s">${m.dz != null ? Math.round(Math.max(m.dx, m.dy, m.dz)) + ' mm · ' : ''}${h.esc(m.kit_title || '')}</div></div>`).join(''));
    el._items = { ...(el._items || {}), ...Object.fromEntries(d.items.map(m => [m.id, m])) };
    el.querySelector('#kbmore').hidden = off >= total;
  };
  let timer;
  el.querySelector('#kbq').oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 220); };
  el.querySelector('#kbpart').onchange = () => load(true);
  el.querySelector('#kbmore').onclick = () => load(false);
  const close = () => el.remove();
  el.querySelector('#kbclose').onclick = close;
  el.onclick = e => {
    if (e.target === el) return close();
    const c = e.target.closest('[data-kbpick]');
    if (c) { const m = el._items[c.dataset.kbpick]; close(); fill(slot, m); }
  };
  load(true);
  el.querySelector('#kbq').focus();
}

async function save(state) {
  saveDraft();
  w.tc.getHelper().visible = false;
  w.grid.visible = false;
  const wasSel = w.sel;
  if (wasSel?.material) wasSel.material.emissive.set(0);
  w.renderer.render(w.scene, w.camera);
  const c = document.createElement('canvas');
  c.width = c.height = 384;
  const s = Math.min(w.canvas.width, w.canvas.height);
  c.getContext('2d').drawImage(w.canvas, (w.canvas.width - s) / 2, (w.canvas.height - s) / 2, s, s, 0, 0, 384, 384);
  w.tc.getHelper().visible = true;
  w.grid.visible = true;
  if (wasSel?.material) wasSel.material.emissive.set(0x2a2110);
  invalidate();
  const r = await h.post('/api/list', { list_id: kb.listId, name: kb.name, kind: 'kitbash', thumb: c.toDataURL('image/png'), items: kb.parts.map(p => ({ id: p.id, slot: p.slot, auto: p.auto, matrix: matrixOf(p) })) });
  kb.listId = r.id;
  saveDraft();
  state.textContent = `Saved as "${kb.name}"`;
}

function bakedParts() {
  return kb.parts.filter(p => p.holder).map(p => {
    const m = new THREE.Matrix4();
    p.holder.updateMatrix();
    m.copy(p.holder.matrix).multiply(new THREE.Matrix4().makeTranslation(-p.pivot.x, -p.pivot.y, -p.pivot.z));
    return { id: p.id, slot: p.slot, matrix: m.toArray() };
  });
}

async function exportParts(state) {
  saveDraft();
  const { job } = await h.post('/api/kitbash/export', { name: kb.name, parts: bakedParts() });
  for (; ;) {
    const s = await h.api('/api/export/' + job);
    state.textContent = `Exporting ${s.done} of ${s.total}…`;
    if (s.state !== 'running') {
      state.innerHTML = s.state === 'done' ? `Exported ${s.total} parts and one assembled STL. <button class="link" id="kbreveal">Open folder</button>` : `Failed: ${h.esc(s.errors.join('; '))}`;
      const r = document.querySelector('#kbreveal');
      if (r) r.onclick = () => h.post('/api/reveal', { folder: s.folder });
      break;
    }
    await new Promise(r => setTimeout(r, 400));
  }
}

export async function openKitbash(view, helpers, listId) {
  closeKitbash();
  h = helpers;
  hist = { past: [], future: [], last: null, busy: 1 };
  view.innerHTML = `<div class="kb">
    <div class="kbleft"><div id="kbslots"></div></div>
    <div class="kbmain">
      <div class="kbtop">
        <input id="kbname" aria-label="Kitbash name">
        <button id="kbsave" class="primary">Save</button>
        <button id="kbexport">Export STLs</button>
        <button id="kbcart">Add parts to print list</button>
        <button id="kbblender">Send to Blender</button>
        <button id="kbscale" title="Show a Space Marine sized figure next to your build">Scale figure</button>
        <button id="kbundo" title="Ctrl+Z" disabled>Undo</button>
        <button id="kbredo" title="Ctrl+Y" disabled>Redo</button>
        <button id="kbnew" class="ghost">New</button>
        <button id="kbrandom" title="Fill the slots with random parts">Surprise me</button>
        <select id="kbfaction" aria-label="Faction for Surprise me"><option value="">Any faction</option>${(h.facets()?.faction || []).filter(f => f.v !== '(none)' && f.v !== 'Unknown').map(f => `<option>${h.esc(f.v)}</option>`).join('')}</select>
        <span id="kbcount"></span>
      </div>
      <div id="stage" class="kbstage">
        <div id="kbtools" hidden>
          <b id="kbsel"></b>
          <button data-mode="translate" title="Shortcut W">Move</button><button data-mode="rotate" title="Shortcut E">Rotate</button><button data-mode="scale" title="Shortcut R">Size</button>
          <span id="kbsize"></span>
          <span class="kbturn">Turn 90°<button data-rot="x" title="Tip forward">X</button><button data-rot="y" title="Tip sideways">Y</button><button data-rot="z" title="Spin">Z</button></span>
          <button data-act="mirror" title="Flip left and right">Mirror</button>
          <button data-act="snap" title="Click a spot on this part, then the spot it connects to">Snap together</button>
          <button data-act="surface" title="Then click where the part should go">Place on surface</button>
          <button data-act="auto">Auto place</button>
        </div>
        <div id="kbhint">Drag to orbit. Click a part to select it. W, E, R switch between move, rotate and size. Ctrl+Z undoes.</div>
      </div>
      <div id="kbstate"></div>
    </div></div>`;
  setupWorld(document.querySelector('#stage'));
  let d = store.get();
  if (listId) {
    const l = await h.api('/api/list/' + listId);
    d = { name: l.name, listId: l.id, parts: l.items.map(x => ({ slot: x.slot, id: x.id, auto: !!x.auto, matrix: x.matrix })) };
    if (l.missing) document.querySelector('#kbstate').textContent = `${l.missing} parts of this kitbash are no longer in the library.`;
  }
  kb = { name: d?.name || 'My kitbash', listId: d?.listId || null, parts: (d?.parts || []).map(p => ({ ...p })) };
  const name = document.querySelector('#kbname');
  name.value = kb.name;
  name.oninput = () => { kb.name = name.value; saveDraft(); };
  const state = document.querySelector('#kbstate');
  renderPanel();
  if (kb.parts.length) {
    const info = await h.api('/api/summary?ids=' + kb.parts.map(p => p.id).join(','));
    kb.parts.forEach(p => { p.info = info.find(m => m.id === p.id); });
    renderPanel();
    state.textContent = 'Loading parts…';
    await Promise.all(kb.parts.map(p => loadPart(p).catch(() => { state.textContent = 'A part could not be loaded.'; })));
    if (!w) return;
    layout();
    frame();
    if (state.textContent === 'Loading parts…') state.textContent = '';
  }
  hist.busy = 0;
  hist.last = stateOf();
  document.querySelector('#kbslots').onclick = e => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      const p = part(rm.dataset.remove);
      if (w.sel === p) { w.tc.detach(); w.sel = null; }
      dropMesh(p);
      kb.parts = kb.parts.filter(x => x !== p);
      layout();
      renderPanel();
      saveDraft();
      return;
    }
    const s = e.target.closest('[data-slot]');
    if (!s) return;
    part(s.dataset.slot) ? select(s.dataset.slot) : picker(s.dataset.slot);
  };
  document.querySelector('#kbslots').ondblclick = e => { const s = e.target.closest('[data-slot]'); if (s) picker(s.dataset.slot); };
  document.querySelector('#kbtools').onclick = e => {
    const b = e.target.closest('button');
    if (!b || !w.sel) return;
    if (b.dataset.mode) setMode(b.dataset.mode);
    if (b.dataset.rot) {  // parts are often stored lying down for printing
      const axis = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[b.dataset.rot];
      w.sel.holder.rotateOnWorldAxis(axis, Math.PI / 2);
      w.sel.holder.updateMatrixWorld(true);
      if (w.sel.auto) layout();
      saveDraft();
      invalidate();
    }
    if (b.dataset.act === 'mirror') { w.sel.holder.scale.x *= -1; w.sel.auto = false; saveDraft(); invalidate(); }
    if (b.dataset.act === 'surface') w.surface = !w.surface;
    if (b.dataset.act === 'snap') startSnap();
    if (b.dataset.act === 'auto') { w.sel.auto = true; w.sel.holder.quaternion.identity(); w.sel.holder.scale.setScalar(w.sel.info?.scale_factor || 1); layout(); saveDraft(); }
    renderPanel();
  };
  document.querySelector('#kbundo').onclick = () => stepHistory(false);
  document.querySelector('#kbredo').onclick = () => stepHistory(true);
  document.querySelector('#kbsave').onclick = () => save(state);
  document.querySelector('#kbexport').onclick = () => kb.parts.length ? exportParts(state) : (state.textContent = 'Add some parts first.');
  document.querySelector('#kbcart').onclick = () => { h.addToCart(kb.parts.map(p => p.id)); state.textContent = `${kb.parts.length} original parts added to the print list.`; };
  document.querySelector('#kbscale').onclick = e => {
    if (w.figure) { w.scene.remove(w.figure); w.figure.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); w.figure = null; e.target.classList.remove('on'); invalidate(); return; }
    e.target.classList.add('on');
    const H = 43, mat = new THREE.MeshStandardMaterial({ color: 0x5b6472, roughness: 0.8 });
    const g = new THREE.Group();
    const add = (geo, x, y, z, rx = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; g.add(m); };
    add(new THREE.CylinderGeometry(16, 16, 3.5, 32), 0, 0, 1.75, Math.PI / 2);
    add(new THREE.CapsuleGeometry(3.4, 11, 4, 12), -4.5, 0, 12, Math.PI / 2);
    add(new THREE.CapsuleGeometry(3.4, 11, 4, 12), 4.5, 0, 12, Math.PI / 2);
    add(new THREE.BoxGeometry(17, 9, 14), 0, 0, 27);
    add(new THREE.SphereGeometry(4.6, 16, 12), 0, 0, H - 4.6);
    add(new THREE.SphereGeometry(5.5, 16, 12), -11, 0, 32);
    add(new THREE.SphereGeometry(5.5, 16, 12), 11, 0, 32);
    const placed = kb.parts.filter(p => p.holder);
    const b = new THREE.Box3();
    placed.forEach(p => b.union(boxOf(p)));
    g.position.set((placed.length ? b.max.x : 0) + 26, 0, 0);
    w.figure = g;
    w.scene.add(g);
    invalidate();
  };
  document.querySelector('#kbrandom').onclick = async () => {
    state.textContent = 'Picking parts…';
    const faction = document.querySelector('#kbfaction').value;
    const mine = hist;
    mine.busy++;   // the whole pick is one undo step
    try {
      for (const [slot, , kind] of SLOTS.filter(x => ['legs', 'torso', 'head', 'backpack', 'armR', 'armL', 'padR', 'padL'].includes(x[0]))) {
        const m = await h.api('/api/random?' + new URLSearchParams({ part: kind, faction }));
        if (m && w) await fill(slot, m);
      }
    } finally {
      mine.busy--;
    }
    if (!w || hist !== mine) return;
    saveDraft();
    state.textContent = 'Parts picked at random. Turn or swap anything that does not fit.';
  };
  document.querySelector('#kbblender').onclick = async () => {
    if (!kb.parts.length) return;
    const total = kb.parts.reduce((a, p) => a + (p.info?.tris || 0), 0);
    if (total > 3000000 && !confirm(`These parts have ${(total / 1e6).toFixed(1)} million triangles and will make your Blender file heavy. Send them anyway?`)) return;
    state.textContent = 'Sending to Blender…';
    const { job } = await h.post('/api/blender', { name: kb.name, parts: bakedParts() });
    for (; ;) {
      const s = await h.api('/api/export/' + job);
      if (s.state !== 'running') { state.textContent = s.state === 'done' ? `In Blender, in the collection "${kb.name}", posed as shown here.` : `Could not reach Blender: ${s.errors.join('; ')}`; break; }
      await new Promise(r => setTimeout(r, 500));
    }
  };
  document.querySelector('#kbnew').onclick = () => {
    if (hist.busy) return;
    const had = kb.parts.length ? { name: kb.name, listId: kb.listId } : null;
    if (w.figure) document.querySelector('#kbscale').click();
    select(null);
    kb.parts.forEach(dropMesh);
    kb.parts = [];
    kb.name = 'My kitbash';
    kb.listId = null;
    name.value = kb.name;
    saveDraft();
    if (had) hist.past.at(-1).keep = had;
    renderPanel();
    syncUndo();
    invalidate();
    state.textContent = '';
  };
}
