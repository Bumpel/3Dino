import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STLLoader } from './vendor/STLLoader.js';
import { OBJLoader } from './vendor/OBJLoader.js';

let ctx = null;
let token = 0;

export function closeViewer() {
  token++;
  if (!ctx) return;
  cancelAnimationFrame(ctx.raf);
  ctx.ro.disconnect();
  // OrbitControls holds a document-level key listener, which would keep the whole scene alive after leaving.
  ctx.controls.dispose();
  ctx.scene.traverse(o => {
    if (o.geometry) {
      o.geometry.dispose();
      o.geometry.attributes = {}; // meshes can be 1 GB: do not wait for anything else to let go of them
      o.geometry.index = null;
    }
    o.material?.dispose?.();
  });
  ctx.scene.clear();
  ctx.renderer.renderLists.dispose();
  ctx.renderer.dispose();
  ctx.renderer.forceContextLoss();
  ctx.renderer.domElement.remove();
  ctx = null;
}

const COLORS = [0xd9a441, 0x5fa8d3, 0x7fb685, 0xd9705b, 0xa98bd6, 0x4fb3a5, 0xd6c35a, 0xc97fa8, 0x8b9bd6, 0xb5895a, 0x6fc7c7, 0xc4c4b0];

/** The box around the main body of an object. A stray speck far away, or a broken vertex, must not push the model out of view. */
export function coreBox(obj) {
  const all = [[], [], []];
  obj.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  obj.traverseVisible(o => {
    const pos = o.isMesh && o.geometry.attributes.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 40000));
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      if (Number.isFinite(v.x + v.y + v.z)) { all[0].push(v.x); all[1].push(v.y); all[2].push(v.z); }
    }
  });
  if (!all[0].length) return { box: new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1)), stray: false };
  const min = new THREE.Vector3(), max = new THREE.Vector3(), lo = new THREE.Vector3(), hi = new THREE.Vector3();
  all.forEach((a, i) => {
    a.sort((x, y) => x - y);
    const p = q => a[Math.min(a.length - 1, Math.floor(a.length * q))], pad = (p(0.995) - p(0.005)) * 0.1;
    min.setComponent(i, a[0]); max.setComponent(i, a[a.length - 1]);
    lo.setComponent(i, p(0.005) - pad); hi.setComponent(i, p(0.995) + pad);
  });
  const stray = max.distanceTo(min) > hi.distanceTo(lo) * 3;
  return { box: stray ? new THREE.Box3(lo, hi) : new THREE.Box3(min, max), stray };
}

export async function fetchBytes(url, msg) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('The server could not read this file.');
  const total = +r.headers.get('Content-Length') || 0;
  const fmt = r.headers.get('X-Mesh-Format');
  const buf = new Uint8Array(total || 0);
  const chunks = [];
  let got = 0;
  const rd = r.body.getReader();
  for (; ;) {
    const { done, value } = await rd.read();
    if (done) break;
    if (total) buf.set(value, got); else chunks.push(value);
    got += value.length;
    if (total) msg(`Loading model… ${Math.round(got / total * 100)}%`);
  }
  if (total) return { buffer: buf.buffer, fmt };
  return { buffer: await new Blob(chunks).arrayBuffer(), fmt };
}

export async function openViewer(stage, m) {
  closeViewer();
  const my = ++token;
  const msgEl = stage.querySelector('#stagemsg');
  const msg = t => { msgEl.textContent = t; };
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  } catch {
    msg('3D is not available in this browser right now. Reload the page, or check that hardware acceleration is on.');
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x0a0c0f);
  stage.prepend(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', () => {
    if (my !== token) return;   // leaving the page ends the context on purpose
    stage.insertAdjacentHTML('beforeend', '<div class="stagelost">This model was too heavy for the graphics card. Reload the page to try again, or close other tabs first.</div>');
  });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  const rim = new THREE.DirectionalLight(0xbcd0ff, 1.1);
  scene.add(camera, key, rim);
  camera.add(key);
  key.position.set(2, 3, 4);
  rim.position.set(-3, 1, -3);

  let dirty = 2;
  const invalidate = () => { dirty = 2; };
  controls.addEventListener('change', invalidate);
  const resize = () => {
    const w = stage.clientWidth, h = stage.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    invalidate();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(stage);
  resize();
  ctx = { renderer, scene, ro, controls, raf: 0 };
  // Only draw when something moved, so a heavy model leaves the GPU idle.
  const loop = () => {
    ctx.raf = requestAnimationFrame(loop);
    controls.update();
    if (dirty > 0) { renderer.render(scene, camera); dirty--; }
  };
  loop();

  try {
    const { buffer, fmt } = await fetchBytes('/mesh/' + m.id, msg);
    if (my !== token) return;
    msg('Preparing model…');
    await new Promise(r => setTimeout(r));
    // Both sides: a file with flipped faces would otherwise look empty or see-through
    const material = new THREE.MeshStandardMaterial({ color: 0xb9b4a9, roughness: 0.62, metalness: 0.05, flatShading: false, side: THREE.DoubleSide });
    let root;
    if (fmt === '.obj') {
      root = new OBJLoader().parse(new TextDecoder().decode(buffer));
      root.traverse(o => { if (o.isMesh) { o.material = material; o.geometry.computeVertexNormals(); } });
      root.rotation.x = Math.PI / 2;
    } else {
      const g = new STLLoader().parse(buffer);
      root = new THREE.Mesh(g, material);
    }
    scene.add(root);
    root.updateMatrixWorld(true);
    const { box, stray } = coreBox(root);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const rad = size.length() / 2 || 1;

    const step = [1, 5, 10, 25, 50, 100].find(s => Math.max(size.x, size.y) / s < 14) || 200;
    const n = Math.ceil(Math.max(size.x, size.y) * 1.4 / step / 2) * 2;
    const grid = new THREE.GridHelper(n * step, n, 0x3a414c, 0x232830);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(c.x, c.y, box.min.z);
    scene.add(grid);

    const home = () => {
      const d = rad / Math.sin(THREE.MathUtils.degToRad(15)) * 1.08;
      const v = new THREE.Vector3(0.55, -0.8, 0.3).normalize();
      camera.position.copy(c).addScaledVector(v, d);
      camera.near = rad / 100; camera.far = d + rad * 20;
      camera.updateProjectionMatrix();
      controls.target.copy(c);
      controls.update();
      invalidate();
    };
    home();
    msgEl.remove();

    const bar = document.createElement('div');
    bar.id = 'stagebar';
    bar.innerHTML = `<button data-a="home">Reset view</button><button data-a="pieces">Colour pieces</button>
      <button data-a="wire">Wireframe</button><button data-a="grid" class="on">Grid ${step} mm</button>`;
    stage.append(bar);
    const info = document.createElement('div');
    info.id = 'pieceinfo';
    info.hidden = !stray;
    if (stray) info.textContent = 'A small piece sits far from the main model, so the view is centred on the main part.';
    stage.append(info);

    let piecesOn = false;
    bar.onclick = async e => {
      const b = e.target.closest('button');
      if (!b) return;
      const a = b.dataset.a;
      if (a === 'home') home();
      if (a === 'wire') { material.wireframe = !material.wireframe; b.classList.toggle('on', material.wireframe); invalidate(); }
      if (a === 'grid') { grid.visible = !grid.visible; b.classList.toggle('on', grid.visible); invalidate(); }
      if (a === 'pieces') {
        if (!root.isMesh) { info.hidden = false; info.textContent = 'Piece colours work on STL files only'; return; }
        piecesOn = !piecesOn;
        b.classList.toggle('on', piecesOn);
        if (piecesOn && !root.geometry.attributes.color) {
          b.disabled = true;
          info.hidden = false;
          info.textContent = 'Finding pieces…';
          const r = await fetch('/pieces/' + m.id);
          b.disabled = false;
          if (!r.ok) { info.textContent = 'Pieces could not be separated for this file'; piecesOn = false; b.classList.remove('on'); return; }
          const count = r.headers.get('X-Pieces');
          const lab = new Uint16Array(await r.arrayBuffer());
          if (my !== token) return;
          const col = new Float32Array(lab.length * 9);
          const pal = COLORS.map(h => new THREE.Color(h));
          for (let t = 0; t < lab.length; t++) {
            const p = pal[lab[t] % pal.length];
            for (let k = 0; k < 3; k++) { const o = t * 9 + k * 3; col[o] = p.r; col[o + 1] = p.g; col[o + 2] = p.b; }
          }
          root.geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
          info.textContent = `${count} separate pieces`;
        }
        material.vertexColors = piecesOn;
        material.color.set(piecesOn ? 0xffffff : 0xb9b4a9);
        material.needsUpdate = true;
        info.hidden = !piecesOn;
        invalidate();
      }
    };
  } catch (err) {
    if (my === token) msg(err.message || 'This model could not be shown.');
  }
}
