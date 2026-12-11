// 3D-Ansicht mit three.js. Zeigt eine oder mehrere Dateien (STL/OBJ) nebeneinander, mit Raster und Maßen.
// Aufgebaut wie der Viewer der Desktop-App (app/static/viewer.js), aber ohne deren Server-Abhängigkeiten.
//
//   const v = await openViewer(stageElement, [{id, ext, original_name}], { onLoaded })
//   v.capture()  -> Promise<Blob>  (aktuelles Bild als PNG, z. B. als Vorschaubild)
//   v.dispose()  -> alles freigeben (wichtig beim Seitenwechsel, Grafikspeicher!)

import * as THREE from 'three';
import { OrbitControls } from '/vendor/OrbitControls.js';
import { STLLoader } from '/vendor/STLLoader.js';
import { OBJLoader } from '/vendor/OBJLoader.js';
import { fmtMm } from './ui.js';

const BG = 0x0a0c0f;
const COLORS = [0xb9b4a9, 0xc9b48a, 0xa9b4b9, 0xb9a9a4, 0xa4b9a9, 0xb4a9b9];

async function fetchMesh(file, onProgress) {
  const r = await fetch(`/api/files/${file.id}/view`);
  if (!r.ok) throw new Error(`${file.original_name}: konnte nicht geladen werden (${r.status})`);
  const total = +r.headers.get('Content-Length') || 0;
  const fmt = r.headers.get('X-Mesh-Format') || file.ext;
  const reader = r.body.getReader();
  const chunks = [];
  let got = 0;
  for (; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress(got / total);
  }
  return { buffer: await new Blob(chunks).arrayBuffer(), fmt };
}

export async function openViewer(stage, files, { onLoaded } = {}) {
  stage.querySelectorAll('canvas,.bar,.dims,.msg').forEach(e => e.remove());
  const msg = document.createElement('div');
  msg.className = 'msg';
  msg.textContent = 'Lädt…';
  stage.append(msg);
  if (!files.length) {
    msg.textContent = 'Diese Datei kann nicht in 3D angezeigt werden. Herunterladen geht trotzdem.';
    return { capture: async () => null, dispose() { }, ok: false };
  }

  let renderer;
  try {
    // preserveDrawingBuffer: damit capture() das aktuelle Bild auslesen kann
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch {
    msg.textContent = '3D ist in diesem Browser gerade nicht verfügbar (WebGL). Hardwarebeschleunigung prüfen.';
    return { capture: async () => null, dispose() { }, ok: false };
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(BG);
  stage.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100000);
  camera.up.set(0, 0, 1);   // Z zeigt nach oben, wie in Slicern üblich
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  const rim = new THREE.DirectionalLight(0xbcd0ff, 1.1);
  scene.add(camera);
  camera.add(key, rim);
  key.position.set(2, 3, 4);
  rim.position.set(-3, 1, -3);

  let dirty = 2, raf = 0, disposed = false;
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
  const loop = () => {   // nur zeichnen, wenn sich etwas bewegt hat: schont die Grafikkarte
    raf = requestAnimationFrame(loop);
    controls.update();
    if (dirty > 0) { renderer.render(scene, camera); dirty--; }
  };
  loop();

  const materials = [];
  const root = new THREE.Group();
  scene.add(root);
  let grid = null;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    controls.dispose();
    scene.traverse(o => { o.geometry?.dispose(); });
    materials.forEach(m => m.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };

  try {
    // Teile nacheinander laden und in einer Reihe nebeneinander stellen
    let x = 0;
    for (const [i, f] of files.entries()) {
      const { buffer, fmt } = await fetchMesh(f, p => {
        msg.textContent = files.length > 1 ? `Lädt Teil ${i + 1} von ${files.length}… ${Math.round(p * 100)} %` : `Lädt… ${Math.round(p * 100)} %`;
      });
      if (disposed) return { capture: async () => null, dispose, ok: false };
      // Beide Seiten zeichnen: Dateien mit verdrehten Flächen sähen sonst löchrig aus
      const material = new THREE.MeshStandardMaterial({ color: COLORS[i % COLORS.length], roughness: 0.62, metalness: 0.05, side: THREE.DoubleSide });
      materials.push(material);
      let obj;
      if (fmt === '.obj') {
        obj = new OBJLoader().parse(new TextDecoder().decode(buffer));
        obj.traverse(o => { if (o.isMesh) { o.material = material; o.geometry.computeVertexNormals(); } });
        obj.rotation.x = Math.PI / 2;   // OBJ ist meist Y-oben
      } else {
        const g = new STLLoader().parse(buffer);
        // Viele Programme schreiben keine (oder falsche) Normalen in STL-Dateien; dann wäre alles schwarz.
        g.computeVertexNormals();
        obj = new THREE.Mesh(g, material);
      }
      // auf den Boden stellen und neben das vorige Teil schieben
      const holder = new THREE.Group();
      holder.add(obj);
      holder.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(holder);
      const size = box.getSize(new THREE.Vector3());
      holder.position.set(x - box.min.x, -box.getCenter(new THREE.Vector3()).y, -box.min.z);
      x += size.x + Math.max(2, size.x * 0.15);
      root.add(holder);
    }
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const rad = size.length() / 2 || 1;

    const step = [1, 5, 10, 25, 50, 100].find(s => Math.max(size.x, size.y) / s < 14) || 200;
    const n = Math.ceil(Math.max(size.x, size.y) * 1.4 / step / 2) * 2;
    grid = new THREE.GridHelper(n * step, n, 0x3a414c, 0x232830);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(c.x, c.y, box.min.z);
    scene.add(grid);

    const home = () => {
      const d = rad / Math.sin(THREE.MathUtils.degToRad(15)) * 1.05;
      camera.position.copy(c).addScaledVector(new THREE.Vector3(0.55, -0.8, 0.35).normalize(), d);
      camera.near = rad / 100;
      camera.far = d + rad * 20;
      camera.updateProjectionMatrix();
      controls.target.copy(c);
      controls.update();
      invalidate();
    };
    home();
    msg.remove();

    const dims = document.createElement('div');
    dims.className = 'dims';
    dims.textContent = `${fmtMm(size.x)} × ${fmtMm(size.y)} × ${fmtMm(size.z)} mm`;
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.innerHTML = `<button data-a="home">Ansicht zurücksetzen</button><button data-a="wire">Drahtgitter</button>
      <button data-a="grid" class="on">Raster ${step} mm</button>`;
    stage.append(bar, dims);
    bar.onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.a === 'home') home();
      if (b.dataset.a === 'wire') { const on = !materials[0]?.wireframe; materials.forEach(m => { m.wireframe = on; }); b.classList.toggle('on', on); invalidate(); }
      if (b.dataset.a === 'grid') { grid.visible = !grid.visible; b.classList.toggle('on', grid.visible); invalidate(); }
    };
  } catch (err) {
    msg.textContent = err.message || 'Dieses Modell kann nicht angezeigt werden.';
    return { capture: async () => null, dispose, ok: false };
  }

  /** Rendert ein Bild in fester Größe (4:3) und gibt es als PNG zurück. Das Raster wird dafür ausgeblendet. */
  const capture = () => new Promise(resolve => {
    const w = stage.clientWidth, h = stage.clientHeight;
    const gridWas = grid.visible;
    grid.visible = false;
    renderer.setPixelRatio(1);
    renderer.setSize(800, 600, false);
    camera.aspect = 4 / 3;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    renderer.domElement.toBlob(blob => {
      grid.visible = gridWas;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      invalidate();
      resolve(blob);
    }, 'image/png');
  });

  onLoaded?.();
  return { capture, dispose, ok: true };
}
