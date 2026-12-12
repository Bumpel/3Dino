/**
 * Ganzes Kit in 3D (Port von app/static/assembly.js): alle Teile eines Kits in einer Szene, von Hand anordnen,
 * wenn die Dateien nicht zusammenpassen, Größen verknüpft. Die Anordnung speichert sich selbst (je Benutzer).
 */
import type { PartSummary } from '@3dino/shared'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'

const CLAY = 0xb9b4a9
export const PART_COLORS = [
  0xd9a441, 0x5fa8d3, 0x7fb685, 0xd9705b, 0xa98bd6, 0x4fb3a5, 0xd6c35a, 0xc97fa8, 0x8b9bd6, 0xb5895a, 0x6fc7c7,
]
export const ASSEMBLY_HINT =
  'Ziehen dreht die Ansicht. Klick wählt ein Teil. W, E, R: verschieben, drehen, Größe. Strg+Z macht rückgängig.'

const noPrint = (m: PartSummary) => (m.tags ?? '').includes('do not print')

/** Leichtere Kopien halten eine Szene mit vielen Teilen in dem, was ein Browser zeichnen kann */
export function liteFor(count: number) {
  const per = 6e6 / Math.max(count, 1)
  return [400000, 200000, 100000, 50000].find((n) => n <= per) ?? 50000
}

/** Vorgestützte Kopien wiederholen die normalen Teile: Sie starten ausgeblendet, wenn es normale gibt */
export function startsOn(m: PartSummary, models: PartSummary[]) {
  const usable = models.filter((x) => x.triangles !== null && !x.analysisError && !noPrint(x))
  const meshes = usable.filter((x) => x.kind === 'mesh')
  const pool = meshes.length ? meshes : usable
  const plain = pool.filter((x) => x.support !== 'presupported')
  return (plain.length ? plain : pool).includes(m)
}

export interface AsmSaved {
  parts: Record<string, { on: boolean; scale: number; matrix: number[] | null }>
  root: number[]
  link: boolean
}

interface APart {
  m: PartSummary
  index: number
  on: boolean
  scale: number
  matrix: number[] | null
  holder: THREE.Group | null
  material: THREE.MeshStandardMaterial | null
  pivot: THREE.Vector3
  loading: boolean
  failed: boolean
}

export interface AsmState {
  parts: { id: number; on: boolean; loading: boolean; failed: boolean }[]
  selected: number | null
  mode: 'translate' | 'rotate' | 'scale'
  sizePct: number
  link: boolean
  colors: boolean
  canUndo: boolean
  canRedo: boolean
  loading: string
}

export class AssemblyEngine {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200000)
  private orbit: OrbitControls
  private tc: TransformControls
  private grid: THREE.GridHelper
  private root = new THREE.Group() // "Alles drehen" dreht diese Gruppe, später geladene Teile drehen mit
  private ro: ResizeObserver
  private raf = 0
  private dirty = 2
  private parts: APart[] = []
  private sel: APart | null = null
  private mode: AsmState['mode'] = 'translate'
  private link = true
  private colors = false
  private lite = 400000
  private past: { s: AsmSaved; key: string }[] = []
  private future: { s: AsmSaved; key: string }[] = []
  private last: { s: AsmSaved; key: string } | null = null
  private busy = 1
  private drag: Map<APart, { n: number; s: THREE.Vector3 | null; pos: THREE.Vector3 | null }> | null = null
  private loadingText = ''
  private disposed = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private cleanup: (() => void)[] = []
  private readonly onChange: () => void
  private readonly onSave: (s: AsmSaved) => void

  constructor(stage: HTMLElement, onChange: () => void, onSave: (s: AsmSaved) => void) {
    this.onChange = onChange
    this.onSave = onSave
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setClearColor(0x0a0c0f)
    stage.prepend(renderer.domElement)
    renderer.domElement.style.display = 'block'
    this.renderer = renderer
    const canvas = renderer.domElement
    this.camera.up.set(0, 0, 1)
    this.camera.position.set(150, -300, 150)
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5), this.camera)
    const key = new THREE.DirectionalLight(0xffffff, 2.4)
    key.position.set(2, 3, 4)
    this.camera.add(key)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.enableDamping = true
    this.grid = new THREE.GridHelper(1, 20, 0x3a414c, 0x232830)
    this.grid.rotation.x = Math.PI / 2
    this.scene.add(this.grid, this.root)
    this.tc = new TransformControls(this.camera, canvas)
    this.tc.setSize(0.8)
    this.scene.add(this.tc.getHelper())
    this.ro = new ResizeObserver(() => {
      renderer.setSize(stage.clientWidth, stage.clientHeight, false)
      this.camera.aspect = stage.clientWidth / Math.max(1, stage.clientHeight)
      this.camera.updateProjectionMatrix()
      this.invalidate()
    })
    this.ro.observe(stage)
    this.tc.addEventListener('change', () => this.invalidate())
    this.orbit.addEventListener('change', () => this.invalidate())
    this.tc.addEventListener('mouseDown', () => {
      if (this.mode === 'scale')
        this.drag = new Map(
          this.parts.map((p) => [
            p,
            { n: p.scale, s: p.holder?.scale.clone() ?? null, pos: p.holder?.position.clone() ?? null },
          ]),
        )
    })
    this.tc.addEventListener('objectChange', () => {
      if (this.mode !== 'scale' || !this.sel?.holder || !this.drag) return
      const st = this.drag.get(this.sel)
      if (!st?.s) return
      const s = this.sel.holder.scale
      const r = Math.max(
        0.02,
        Math.abs(
          [s.x / st.s.x, s.y / st.s.y, s.z / st.s.z].reduce((b, x) => (Math.abs(x - 1) > Math.abs(b - 1) ? x : b), 1),
        ),
      )
      for (const p of this.link ? this.parts : [this.sel]) {
        const b = this.drag.get(p)
        if (!b) continue
        p.scale = b.n * r
        if (!p.holder || !b.s) continue
        p.holder.scale.copy(b.s).multiplyScalar(r)
        if (this.link && b.pos) p.holder.position.copy(b.pos).multiplyScalar(r)
      }
      this.onChange()
    })
    this.tc.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value
      if (!e.value) {
        this.drag = null
        this.record()
      }
    })
    const ray = new THREE.Raycaster()
    const at = { x: 0, y: 0 }
    const down = (ev: PointerEvent) => {
      at.x = ev.clientX
      at.y = ev.clientY
    }
    const up = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - at.x, ev.clientY - at.y) > 4 || this.tc.dragging) return
      const r = canvas.getBoundingClientRect()
      ray.setFromCamera(
        new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, (-(ev.clientY - r.top) / r.height) * 2 + 1),
        this.camera,
      )
      const hit = ray.intersectObjects(
        this.shown()
          .filter((p) => p.holder)
          .map((p) => p.holder as THREE.Object3D),
        true,
      )[0]
      let o: THREE.Object3D | null = hit?.object ?? null
      while (o && !o.userData.part) o = o.parent
      this.select((o?.userData.part as APart | undefined)?.m.id ?? null)
    }
    const onKey = (ev: KeyboardEvent) => {
      const typing = /INPUT|SELECT|TEXTAREA/.test((document.activeElement as HTMLElement | null)?.tagName ?? '')
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && /^[zy]$/i.test(ev.key)) {
        if (typing) return
        ev.preventDefault()
        void this.step(ev.key.toLowerCase() === 'y' || ev.shiftKey)
        return
      }
      if (ev.ctrlKey || ev.metaKey || typing) return
      const m = ({ w: 'translate', e: 'rotate', r: 'scale' } as const)[ev.key.toLowerCase() as 'w']
      if (m) this.setMode(m)
      if (ev.key === 'Escape') this.select(null)
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerup', up)
    window.addEventListener('keydown', onKey)
    this.cleanup.push(
      () => canvas.removeEventListener('pointerdown', down),
      () => canvas.removeEventListener('pointerup', up),
      () => window.removeEventListener('keydown', onKey),
    )
    const loop = () => {
      this.raf = requestAnimationFrame(loop)
      this.orbit.update()
      if (this.dirty > 0) {
        renderer.render(this.scene, this.camera)
        this.dirty--
      }
    }
    loop()
  }

  dispose() {
    this.flush()
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    for (const c of this.cleanup) c()
    this.tc.detach()
    this.tc.dispose()
    this.orbit.dispose()
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose()
        ;(o.material as THREE.Material).dispose()
      }
    })
    this.scene.clear()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }

  private invalidate() {
    this.dirty = 2
  }
  private shown() {
    return this.parts.filter((p) => p.on)
  }

  state(): AsmState {
    const p = this.sel ?? this.shown()[0] ?? this.parts[0]
    return {
      parts: this.parts.map((x) => ({ id: x.m.id, on: x.on, loading: x.loading, failed: x.failed })),
      selected: this.sel?.m.id ?? null,
      mode: this.mode,
      sizePct: p ? Math.round(p.scale * 1000) / 10 : 100,
      link: this.link,
      colors: this.colors,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      loading: this.loadingText,
    }
  }

  /** Startet mit den Teilen eines Kits und (falls vorhanden) der gespeicherten Anordnung */
  async start(models: PartSummary[], saved: AsmSaved | null): Promise<string> {
    this.link = saved?.link ?? true
    this.parts = models.map((m, index) => {
      const t = saved?.parts?.[m.id]
      return {
        m,
        index,
        on: t ? t.on : startsOn(m, models),
        scale: t?.scale ?? m.scaleFix?.factor ?? 1,
        matrix: t?.matrix ?? null,
        holder: null,
        material: null,
        pivot: new THREE.Vector3(),
        loading: false,
        failed: false,
      }
    })
    this.lite = liteFor(this.shown().length)
    if (saved?.root) this.root.quaternion.fromArray(saved.root)
    this.onChange()
    let note = ''
    if (this.parts.length) {
      await this.loadShown()
      if (this.disposed) return ''
      if (!saved && this.isStacked()) {
        this.layoutSide()
        note =
          'Die Dateien dieses Kits liegen alle an derselben Stelle, deshalb stehen die Teile nebeneinander. Schieb sie von Hand zusammen, wenn du magst.'
      }
      this.frame()
    }
    this.busy = 0
    this.last = this.stateOf()
    this.onChange()
    return note
  }

  private async loadPart(p: APart) {
    if (p.holder || p.loading) return
    p.loading = true
    this.onChange()
    try {
      const big = (p.m.triangles ?? 0) > this.lite
      const res = await fetch(`/api/parts/${p.m.id}/stl?lite=${big ? this.lite : 0}`, { credentials: 'same-origin' })
      if (!res.ok) throw new Error(String(res.status))
      const buffer = await res.arrayBuffer()
      if (this.disposed) return
      const material = new THREE.MeshStandardMaterial({
        color: this.colors ? PART_COLORS[p.index % PART_COLORS.length] : CLAY,
        roughness: 0.62,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })
      const geometry = new STLLoader().parse(buffer)
      geometry.computeVertexNormals()
      const inner = new THREE.Group()
      inner.add(new THREE.Mesh(geometry, material))
      // Drehpunkt in der Mitte des Teils
      const c = new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3())
      if (![c.x, c.y, c.z].every(Number.isFinite)) c.set(0, 0, 0)
      inner.position.copy(c).negate()
      p.pivot = c
      p.material = material
      const holder = new THREE.Group()
      holder.userData.part = p
      holder.add(inner)
      holder.visible = p.on
      p.holder = holder
      this.place(p)
      this.root.add(holder)
      holder.updateMatrixWorld(true)
    } catch {
      p.failed = true
    }
    p.loading = false
    this.onChange()
    this.invalidate()
  }

  /** Wohin ein frisch geladenes Teil kommt: gespeicherte Stelle oder dorthin, wo seine Datei es hinlegt */
  private place(p: APart) {
    if (!p.holder) return
    if (p.matrix) {
      new THREE.Matrix4().fromArray(p.matrix).decompose(p.holder.position, p.holder.quaternion, p.holder.scale)
      return
    }
    p.holder.position.copy(p.pivot).multiplyScalar(p.scale)
    p.holder.scale.setScalar(p.scale)
  }

  /** Lädt einige Teile gleichzeitig, die größten zuerst, damit die Form früh sichtbar wird */
  private async loadShown() {
    const todo = this.shown()
      .filter((p) => !p.holder && !p.loading && !p.failed)
      .sort((x, y) => y.m.sizeBytes - x.m.sizeBytes)
    if (!todo.length) return
    let done = 0
    let next = 0
    this.busy++
    const worker = async () => {
      while (!this.disposed && next < todo.length) {
        await this.loadPart(todo[next++] as APart)
        done++
        this.loadingText = `Teile werden geladen: ${done} von ${todo.length}`
        this.onChange()
      }
    }
    await Promise.all([worker(), worker(), worker()])
    this.busy--
    const bad = this.parts.filter((p) => p.failed && p.on).length
    this.loadingText = bad ? `${bad} Teile konnten nicht geladen werden; sie sind in der Liste markiert.` : ''
    this.onChange()
  }

  private stateOf() {
    const parts: AsmSaved['parts'] = {}
    for (const p of this.parts) {
      p.holder?.updateMatrix()
      parts[p.m.id] = { on: p.on, scale: p.scale, matrix: p.holder ? p.holder.matrix.toArray() : p.matrix }
    }
    const s: AsmSaved = { parts, root: this.root.quaternion.toArray(), link: this.link }
    return { s, key: JSON.stringify(s) }
  }

  private record() {
    if (this.busy) return
    const now = this.stateOf()
    if (now.key === this.last?.key) return
    if (this.last) {
      this.past.push(this.last)
      if (this.past.length > 100) this.past.shift()
      this.future = []
    }
    this.last = now
    this.onChange()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.flush(), 700)
  }

  /** Die Anordnung speichert sich selbst, wie der Kitbash-Entwurf */
  flush() {
    if (!this.saveTimer || !this.last) return
    clearTimeout(this.saveTimer)
    this.saveTimer = null
    this.onSave(this.last.s)
  }

  private apply(s: AsmSaved) {
    this.root.quaternion.fromArray(s.root)
    for (const p of this.parts) {
      const t = s.parts[p.m.id]
      if (!t) continue
      p.on = t.on
      p.scale = t.scale
      p.matrix = t.matrix
      if (!p.holder) continue
      p.holder.visible = p.on
      this.place(p)
      p.holder.updateMatrixWorld(true)
    }
    this.link = s.link
  }

  async step(redo: boolean) {
    if (this.busy || this.tc.dragging || !this.last) return
    const [from, to] = redo ? [this.future, this.past] : [this.past, this.future]
    const s = from.pop()
    if (!s) return
    to.push(this.last)
    const sel = this.sel?.m.id ?? null
    this.select(null)
    this.apply(s.s)
    await this.loadShown()
    if (this.disposed) return
    this.last = s
    if (sel && this.parts.find((p) => p.m.id === sel)?.on) this.select(sel)
    this.onChange()
    this.invalidate()
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => this.flush(), 700)
  }

  select(id: number | null) {
    this.sel?.material?.emissive.set(0)
    const p = id === null ? null : (this.parts.find((x) => x.m.id === id) ?? null)
    this.sel = p?.holder && p.on ? p : null
    if (this.sel?.holder) {
      this.tc.attach(this.sel.holder)
      this.sel.material?.emissive.set(0x2a2110)
    } else this.tc.detach()
    this.onChange()
    this.invalidate()
  }

  setMode(mode: AsmState['mode']) {
    this.mode = mode
    this.tc.setMode(mode)
    this.onChange()
    this.invalidate()
  }

  async show(ids: Set<number> | ((p: PartSummary) => boolean)) {
    for (const p of this.parts) p.on = typeof ids === 'function' ? ids(p.m) : ids.has(p.m.id)
    for (const p of this.parts) if (p.holder) p.holder.visible = p.on
    if (this.sel && !this.sel.on) this.select(null)
    await this.loadShown()
    this.record()
    this.invalidate()
  }

  async toggle(id: number, on: boolean) {
    const p = this.parts.find((x) => x.m.id === id)
    if (!p) return
    p.on = on
    if (p.holder) p.holder.visible = on
    if (this.sel === p && !on) this.select(null)
    await this.loadShown()
    this.record()
    this.invalidate()
  }

  frame() {
    const placed = this.shown().filter((p) => p.holder)
    if (!placed.length) return
    const box = new THREE.Box3()
    for (const p of placed) box.union(new THREE.Box3().setFromObject(p.holder as THREE.Object3D))
    const c = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3())
    const rad = size.length() / 2 || 10
    const d = (rad / Math.sin(THREE.MathUtils.degToRad(15))) * 1.1
    this.camera.position.copy(c).addScaledVector(new THREE.Vector3(0.5, -0.8, 0.35).normalize(), d)
    this.camera.near = rad / 100
    this.camera.far = d + rad * 30
    this.camera.updateProjectionMatrix()
    this.orbit.target.copy(c)
    this.orbit.update()
    const w = Math.max(size.x, size.y) * 1.5
    this.grid.scale.set(w, 1, w)
    this.grid.position.set(c.x, c.y, box.min.z)
    this.invalidate()
  }

  /** Jedes Teil zurück dorthin, wo seine eigene Datei es hinlegt */
  layoutFiles() {
    this.select(null)
    for (const p of this.parts) {
      p.matrix = null
      if (!p.holder) continue
      p.holder.quaternion.identity()
      this.place(p)
    }
    this.root.quaternion.identity()
    this.record()
    this.frame()
  }

  /** Teile in Reihen nebeneinander, für Kits, deren Dateien alle an derselben Stelle liegen */
  layoutSide() {
    this.select(null)
    const q = this.root.quaternion.clone()
    this.root.quaternion.identity()
    this.root.updateMatrixWorld(true)
    const items = this.shown()
      .filter((p) => p.holder)
      .map((p) => ({ p, b: new THREE.Box3().setFromObject(p.holder as THREE.Object3D) }))
    items.sort((x, y) => y.b.getSize(new THREE.Vector3()).y - x.b.getSize(new THREE.Vector3()).y)
    const sizes = items.map((i) => i.b.getSize(new THREE.Vector3()))
    const gap = 6 * (items[0]?.p.scale ?? 1)
    const width = Math.sqrt(sizes.reduce((t, s) => t + (s.x + gap) * (s.y + gap), 0)) * 1.25
    let x = 0
    let y = 0
    let row = 0
    items.forEach(({ p, b }, i) => {
      const s = sizes[i] as THREE.Vector3
      if (x > 0 && x + s.x > width) {
        x = 0
        y += row + gap
        row = 0
      }
      const c = b.getCenter(new THREE.Vector3())
      p.holder?.position.add(new THREE.Vector3(x + s.x / 2 - c.x, y + s.y / 2 - c.y, -b.min.z))
      p.holder?.updateMatrixWorld(true)
      x += s.x + gap
      row = Math.max(row, s.y)
    })
    this.root.quaternion.copy(q)
    this.root.updateMatrixWorld(true)
    this.record()
    this.frame()
  }

  /** Druckfertige Kits legen oft alle Teile an dieselbe Stelle; das sähe aus wie ein Klumpen */
  private isStacked() {
    const pts = this.shown()
      .filter((p) => p.holder)
      .map((p) => p.pivot)
    if (pts.length < 3) return false
    return pts.filter((c) => Math.hypot(c.x, c.y) < 12).length / pts.length >= 0.5
  }

  turnAll(axis: 'x' | 'y' | 'z') {
    const v = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[axis]
    this.root.rotateOnWorldAxis(v, Math.PI / 2)
    this.record()
    this.frame()
  }

  setColors(on: boolean) {
    this.colors = on
    for (const p of this.parts) p.material?.color.set(on ? (PART_COLORS[p.index % PART_COLORS.length] as number) : CLAY)
    this.onChange()
    this.invalidate()
  }

  setLink(on: boolean) {
    this.link = on
    this.record()
  }

  setSize(pct: number) {
    const p = this.sel ?? this.shown()[0]
    if (!p || !(pct > 0)) return
    const r = pct / 100 / p.scale
    for (const x of this.link ? this.parts : [p]) {
      x.scale *= r
      if (!x.holder) {
        if (x.matrix)
          x.matrix = new THREE.Matrix4()
            .fromArray(x.matrix)
            .premultiply(new THREE.Matrix4().makeScale(r, r, r))
            .toArray()
        continue
      }
      x.holder.scale.multiplyScalar(r)
      if (this.link) x.holder.position.multiplyScalar(r)
      x.holder.updateMatrixWorld(true)
    }
    this.record()
    this.frame()
  }

  /** Größen für Export und Plattenplaner */
  scales(): { fileId: number; factor: number }[] {
    return this.parts.map((p) => ({ fileId: p.m.id, factor: p.scale }))
  }

  shownIds(): number[] {
    return this.shown().map((p) => p.m.id)
  }

  /** PNG der aktuellen Ansicht (ohne Griffe und Raster), z. B. als Titelbild des Kits */
  capture(): Promise<Blob | null> {
    const helper = this.tc.getHelper()
    helper.visible = false
    this.grid.visible = false
    this.sel?.material?.emissive.set(0)
    this.renderer.render(this.scene, this.camera)
    return new Promise((resolve) =>
      this.renderer.domElement.toBlob((b) => {
        helper.visible = true
        this.grid.visible = true
        this.sel?.material?.emissive.set(0x2a2110)
        this.invalidate()
        resolve(b)
      }, 'image/png'),
    )
  }
}
