/**
 * Kitbash-Engine (Port von app/static/kitbash.js der Desktop-App): eine three.js-Szene, in der Teile verschiedener
 * Kits zu einer Figur zusammengesetzt werden. Bewusst imperativ, nicht als React-Komponenten: Die Szene lebt
 * unabhängig vom Rendern der Oberfläche, React bekommt nur Änderungen gemeldet (onChange).
 *
 * Koordinaten wie auf dem Server: Z oben, Modelle schauen nach -Y (die rechte Seite einer Figur liegt bei -X).
 * Die gespeicherte Matrix bildet die Original-Koordinaten der Datei ab; der Server "backt" sie beim Export.
 */
import type { PartSummary, Socket } from '@3dino/shared'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'

export type SlotId =
  | 'base'
  | 'legs'
  | 'torso'
  | 'head'
  | 'backpack'
  | 'armR'
  | 'armL'
  | 'padR'
  | 'padL'
  | 'weapon'
  | 'extra1'
  | 'extra2'
  | 'extra3'

/** Slot, Anzeigename, passender Teiletyp */
export const SLOTS: [SlotId, string, string][] = [
  ['base', 'Base', 'Base'],
  ['legs', 'Beine', 'Legs'],
  ['torso', 'Torso', 'Torso'],
  ['head', 'Kopf', 'Head'],
  ['backpack', 'Rucksack', 'Backpack'],
  ['armR', 'Rechter Arm', 'Arm'],
  ['armL', 'Linker Arm', 'Arm'],
  ['padR', 'Rechter Schulterpanzer', 'Shoulder pad'],
  ['padL', 'Linker Schulterpanzer', 'Shoulder pad'],
  ['weapon', 'Waffe', 'Weapon'],
  ['extra1', 'Extra-Teil', ''],
  ['extra2', 'Extra-Teil', ''],
  ['extra3', 'Extra-Teil', ''],
]
const ORDER: SlotId[] = ['base', 'legs', 'torso', 'head', 'backpack', 'armR', 'armL', 'padR', 'padL', 'weapon']
export const COLORS: Record<SlotId, number> = {
  base: 0x8a8f98,
  legs: 0x5fa8d3,
  torso: 0xd9a441,
  head: 0xd9705b,
  backpack: 0x7fb685,
  armR: 0xa98bd6,
  armL: 0x8b9bd6,
  padR: 0x4fb3a5,
  padL: 0x6fc7c7,
  weapon: 0xc97fa8,
  extra1: 0xd6c35a,
  extra2: 0xb5895a,
  extra3: 0xc4c4b0,
}
const CLAY = 0xb9b4a9

/** Längste Seite eines Teils als Anteil der Figurenhöhe. Weit davon weg = aus einem Kit anderen Maßstabs. */
const SHARE: Partial<Record<SlotId, number>> = {
  head: 0.24,
  backpack: 0.42,
  armR: 0.55,
  armL: 0.55,
  padR: 0.36,
  padL: 0.36,
  weapon: 0.6,
}

export const slotLabel = (s: SlotId) => SLOTS.find((x) => x[0] === s)?.[1] ?? s
export const slotKind = (s: SlotId) => SLOTS.find((x) => x[0] === s)?.[2] ?? ''

/** In welchen Slot ein Teil passt (für "Im Kitbash" auf der Teil-Seite) */
export function slotFor(part: string | null, taken: (s: SlotId) => boolean): SlotId {
  const map: Record<string, SlotId[]> = {
    Base: ['base'],
    Legs: ['legs'],
    Torso: ['torso'],
    'Full model': ['torso'],
    Head: ['head'],
    Backpack: ['backpack'],
    Arm: ['armR', 'armL'],
    Hand: ['armR', 'armL'],
    'Shoulder pad': ['padR', 'padL'],
    Weapon: ['weapon'],
  }
  const options: SlotId[] = [...(map[part ?? ''] ?? []), 'extra1', 'extra2', 'extra3']
  return options.find((s) => !taken(s)) ?? (options[0] as SlotId)
}

export interface SavedPart {
  slot: SlotId
  id: number
  auto: boolean
  matrix: number[] | null
}

interface Part extends SavedPart {
  info: PartSummary | null
  holder: THREE.Group | null
  material: THREE.MeshStandardMaterial | null
  pivot: THREE.Vector3 | null
  sockets: Socket[] | null
}

interface Snapshot {
  parts: SavedPart[]
  key: string
}

export type Mode = 'translate' | 'rotate' | 'scale'
export type Hint = string

export interface EngineState {
  parts: { slot: SlotId; id: number; info: PartSummary | null; loaded: boolean }[]
  selected: SlotId | null
  mode: Mode
  surface: boolean
  snapping: boolean
  sizePct: number | null
  canUndo: boolean
  canRedo: boolean
  hint: Hint
  figure: boolean
  colors: boolean
}

const HINT =
  'Ziehen dreht die Ansicht. Klick wählt ein Teil. W, E, R: verschieben, drehen, Größe. Strg+Z macht rückgängig.'

export interface EngineOptions {
  /** URL der STL eines Teils (vom Server, Z oben) */
  meshUrl: (p: PartSummary | { id: number }) => string
  sockets: (id: number) => Promise<Socket[]>
  onChange: () => void
  onError: (message: string) => void
}

export class KitbashEngine {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100000)
  private orbit: OrbitControls
  private tc: TransformControls
  private grid: THREE.GridHelper
  private ro: ResizeObserver
  private raf = 0
  private dirty = 2
  private parts: Part[] = []
  private sel: Part | null = null
  private mode: Mode = 'translate'
  private surface = false
  private snap: { from?: { point: THREE.Vector3; normal: THREE.Vector3 }; dot?: THREE.Mesh } | null = null
  private figure: THREE.Group | null = null
  private colors = true
  private hint: Hint = HINT
  private hist = { past: [] as Snapshot[], future: [] as Snapshot[], last: null as Snapshot | null, busy: 0 }
  private disposed = false
  private readonly opts: EngineOptions
  private readonly stage: HTMLElement
  private cleanup: (() => void)[] = []

  constructor(stage: HTMLElement, opts: EngineOptions) {
    this.stage = stage
    this.opts = opts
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
    this.camera.position.set(45, -130, 55)
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x30343c, 1.5), this.camera)
    const key = new THREE.DirectionalLight(0xffffff, 2.4)
    key.position.set(2, 3, 4)
    this.camera.add(key)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.enableDamping = true
    this.orbit.target.set(0, 0, 25)
    this.grid = new THREE.GridHelper(120, 24, 0x3a414c, 0x232830)
    this.grid.rotation.x = Math.PI / 2
    this.scene.add(this.grid)
    this.tc = new TransformControls(this.camera, canvas)
    this.tc.setSize(0.8)
    this.scene.add(this.tc.getHelper())
    this.tc.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value
      if (!e.value && this.sel) {
        this.sel.auto = false
        this.commit()
      }
    })
    this.tc.addEventListener('change', () => this.invalidate())
    this.tc.addEventListener('objectChange', () => this.opts.onChange())
    this.orbit.addEventListener('change', () => this.invalidate())
    this.ro = new ResizeObserver(() => {
      renderer.setSize(stage.clientWidth, stage.clientHeight, false)
      this.camera.aspect = stage.clientWidth / Math.max(1, stage.clientHeight)
      this.camera.updateProjectionMatrix()
      this.invalidate()
    })
    this.ro.observe(stage)
    // Klick (ohne Ziehen) wählt Teile aus oder setzt Andock-/Platzierpunkte
    const at = { x: 0, y: 0 }
    const down = (ev: PointerEvent) => {
      at.x = ev.clientX
      at.y = ev.clientY
    }
    const up = (ev: PointerEvent) => this.click(ev, at)
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerup', up)
    const onKey = (ev: KeyboardEvent) => this.key(ev)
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

  // ── Zustand für die Oberfläche ──────────────────────────────────────────

  state(): EngineState {
    const s = this.sel?.holder?.scale
    return {
      parts: this.parts.map((p) => ({ slot: p.slot, id: p.id, info: p.info, loaded: Boolean(p.holder) })),
      selected: this.sel?.slot ?? null,
      mode: this.mode,
      surface: this.surface,
      snapping: Boolean(this.snap),
      sizePct: s ? Math.round(Math.abs(s.x) * 100) : null,
      canUndo: this.hist.past.length > 0,
      canRedo: this.hist.future.length > 0,
      hint: this.hint,
      figure: Boolean(this.figure),
      colors: this.colors,
    }
  }

  saved(): SavedPart[] {
    return this.parts.map((p) => ({ slot: p.slot, id: p.id, auto: p.auto, matrix: this.matrixOf(p) }))
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    for (const c of this.cleanup) c()
    this.tc.detach()
    this.tc.dispose()
    this.orbit.dispose()
    for (const p of this.parts) this.dropMesh(p)
    this.scene.clear()
    this.renderer.renderLists.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }

  private invalidate() {
    this.dirty = 2
  }

  private matrixOf(p: Part): number[] | null {
    if (!p.holder) return p.matrix
    p.holder.updateMatrix()
    return p.holder.matrix.toArray()
  }
  private part(s: SlotId | null | undefined) {
    return this.parts.find((p) => p.slot === s)
  }
  private boxOf(p: Part) {
    return new THREE.Box3().setFromObject(p.holder as THREE.Object3D)
  }

  // ── Rückgängig: jede abgeschlossene Aktion endet in commit() ───────────

  private snapshot(): Snapshot {
    const parts = this.saved().sort((a, b) => (a.slot < b.slot ? -1 : 1))
    return { parts, key: JSON.stringify(parts) }
  }

  private commit() {
    this.opts.onChange()
    if (this.hist.busy || this.disposed) return
    const now = this.snapshot()
    if (now.key === this.hist.last?.key) return
    if (this.hist.last) {
      this.hist.past.push(this.hist.last)
      if (this.hist.past.length > 100) this.hist.past.shift()
      this.hist.future = []
    }
    this.hist.last = now
    this.opts.onChange()
  }

  async undo(redo = false) {
    if (this.hist.busy || this.tc.dragging) return
    const [from, to] = redo ? [this.hist.future, this.hist.past] : [this.hist.past, this.hist.future]
    const s = from.pop()
    if (!s || !this.hist.last) return
    to.push(this.hist.last)
    await this.restore(s)
  }

  /** Stellt einen Stand wieder her. Teile, die bleiben, behalten ihr Mesh; nur entfernte werden neu geladen. */
  private async restore(s: Snapshot) {
    this.hist.busy++
    const was = this.sel?.slot
    this.select(null)
    for (const p of [...this.parts]) {
      if (s.parts.some((t) => t.slot === p.slot && t.id === p.id)) continue
      this.dropMesh(p)
      this.parts = this.parts.filter((x) => x !== p)
    }
    const fresh: Part[] = []
    for (const t of s.parts) {
      const p = this.part(t.slot)
      if (!p) {
        const info = this.infoCache.get(t.id) ?? null
        fresh.push({ ...t, info, holder: null, material: null, pivot: null, sockets: null })
        continue
      }
      p.auto = t.auto
      p.matrix = t.matrix
      if (p.holder && t.matrix) {
        new THREE.Matrix4().fromArray(t.matrix).decompose(p.holder.position, p.holder.quaternion, p.holder.scale)
        p.holder.updateMatrixWorld(true)
      }
    }
    this.parts.push(...fresh)
    this.opts.onChange()
    await Promise.all(fresh.map((p) => this.loadPart(p).catch(() => undefined)))
    this.hist.busy--
    if (this.disposed) return
    this.select(this.part(was)?.holder ? (was ?? null) : null)
    this.hist.last = this.snapshot()
    this.opts.onChange()
    this.invalidate()
  }

  // ── Laden ──────────────────────────────────────────────────────────────

  private infoCache = new Map<number, PartSummary>()

  /** Ganzen Stand laden (Entwurf oder gespeicherte Liste) */
  async load(parts: SavedPart[], infos: PartSummary[]) {
    for (const i of infos) this.infoCache.set(i.id, i)
    this.hist = { past: [], future: [], last: null, busy: 1 }
    this.select(null)
    for (const p of this.parts) this.dropMesh(p)
    this.parts = parts.map((p) => ({
      ...p,
      info: this.infoCache.get(p.id) ?? null,
      holder: null,
      material: null,
      pivot: null,
      sockets: null,
    }))
    this.opts.onChange()
    await Promise.all(
      this.parts.map((p) =>
        this.loadPart(p).catch(() => {
          this.opts.onError(`${p.info?.title ?? 'Ein Teil'} konnte nicht geladen werden.`)
        }),
      ),
    )
    if (this.disposed) return
    this.layout()
    this.frame()
    this.hist.busy = 0
    this.hist.last = this.snapshot()
    this.opts.onChange()
  }

  private async loadPart(p: Part) {
    const res = await fetch(this.opts.meshUrl(p.info ?? { id: p.id }), { credentials: 'same-origin' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buffer = await res.arrayBuffer()
    if (this.disposed) return
    const material = new THREE.MeshStandardMaterial({
      color: this.colors ? COLORS[p.slot] : CLAY,
      roughness: 0.62,
      metalness: 0.05,
      side: THREE.DoubleSide,
    })
    const geometry = new STLLoader().parse(buffer)
    geometry.computeVertexNormals()
    const inner = new THREE.Group()
    inner.add(new THREE.Mesh(geometry, material))
    p.material = material
    // Drehpunkt in der Mitte des Teils, damit Drehen natürlich wirkt. Die Matrix bildet trotzdem die Original-Koordinaten ab.
    const c = new THREE.Box3().setFromObject(inner).getCenter(new THREE.Vector3())
    inner.position.copy(c).negate()
    p.pivot = c
    const holder = new THREE.Group()
    holder.userData.slot = p.slot
    holder.add(inner)
    p.holder = holder
    this.scene.add(holder)
    if (p.matrix) new THREE.Matrix4().fromArray(p.matrix).decompose(holder.position, holder.quaternion, holder.scale)
    else holder.scale.setScalar(p.info?.scaleFix?.factor ?? 1)
    holder.updateMatrixWorld(true)
    this.invalidate()
  }

  private dropMesh(p: Part) {
    p.holder?.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose()
        ;(o.material as THREE.Material).dispose()
      }
    })
    p.holder?.parent?.remove(p.holder)
    p.holder = null
  }

  /** Teil in einen Slot setzen (ersetzt, was dort war) */
  async fill(slot: SlotId, info: PartSummary) {
    this.infoCache.set(info.id, info)
    this.hist.busy++
    try {
      const old = this.part(slot)
      if (old) {
        if (this.sel === old) {
          this.tc.detach()
          this.sel = null
        }
        this.dropMesh(old)
        this.parts = this.parts.filter((p) => p !== old)
      }
      const p: Part = {
        slot,
        id: info.id,
        info,
        auto: true,
        matrix: null,
        holder: null,
        material: null,
        pivot: null,
        sockets: null,
      }
      this.parts.push(p)
      this.opts.onChange()
      try {
        await this.loadPart(p)
      } catch {
        this.parts = this.parts.filter((x) => x !== p)
        this.opts.onError(`${info.title} konnte nicht geladen werden.`)
        return
      }
      if (this.disposed) return
      this.layout()
      this.select(slot)
      this.frame()
    } finally {
      this.hist.busy--
    }
    this.commit()
  }

  remove(slot: SlotId) {
    const p = this.part(slot)
    if (!p) return
    if (this.sel === p) {
      this.tc.detach()
      this.sel = null
    }
    this.dropMesh(p)
    this.parts = this.parts.filter((x) => x !== p)
    this.layout()
    this.commit()
    this.invalidate()
  }

  clear() {
    this.select(null)
    if (this.figure) this.toggleFigure()
    for (const p of this.parts) this.dropMesh(p)
    this.parts = []
    this.commit()
    this.invalidate()
  }

  /** Mehrere Schritte als ein Rückgängig-Schritt (z. B. "Überrasch mich") */
  async batch(fn: () => Promise<void>) {
    this.hist.busy++
    try {
      await fn()
    } finally {
      this.hist.busy--
    }
    this.commit()
  }

  // ── Anordnen ───────────────────────────────────────────────────────────

  private moveTo(
    p: Part,
    t: Partial<Record<'cx' | 'cy' | 'cz' | 'minX' | 'maxX' | 'minY' | 'maxY' | 'minZ' | 'maxZ', number>>,
  ) {
    const b = this.boxOf(p)
    const d = new THREE.Vector3()
    const c = b.getCenter(new THREE.Vector3())
    if (t.cx != null) d.x = t.cx - c.x
    if (t.cy != null) d.y = t.cy - c.y
    if (t.cz != null) d.z = t.cz - c.z
    if (t.minX != null) d.x = t.minX - b.min.x
    if (t.maxX != null) d.x = t.maxX - b.max.x
    if (t.minY != null) d.y = t.minY - b.min.y
    if (t.maxY != null) d.y = t.maxY - b.max.y
    if (t.minZ != null) d.z = t.minZ - b.min.z
    if (t.maxZ != null) d.z = t.maxZ - b.max.z
    p.holder?.position.add(d)
    p.holder?.updateMatrixWorld(true)
  }

  private fitSize(p: Part, legs: THREE.Box3 | null, torso: THREE.Box3 | null) {
    const share = SHARE[p.slot]
    if (!share || !torso || !p.holder) return
    const own = p.info?.scaleFix?.factor ?? 1
    p.holder.scale.setScalar(own)
    p.holder.updateMatrixWorld(true)
    // Teile eines Kits passen schon zueinander
    const kits = [this.part('torso'), this.part('legs')].map((x) => x?.info?.modelId)
    if (kits.includes(p.info?.modelId)) return
    const th = torso.max.z - torso.min.z
    const figure = legs ? th * 0.82 + legs.max.z - legs.min.z : Math.max(th, (torso.max.x - torso.min.x) * 2)
    const s = this.boxOf(p).getSize(new THREE.Vector3())
    const ratio = (figure * share) / Math.max(s.x, s.y, s.z)
    if (ratio < 0.6 || ratio > 1.6) {
      p.holder.scale.setScalar(own * ratio)
      p.holder.updateMatrixWorld(true)
    }
  }

  /** Grobe Anordnung über Begrenzungsboxen, in Bau-Reihenfolge. Von Hand verschobene Teile bleiben, wo sie sind. */
  layout() {
    for (const slot of ORDER) {
      const p = this.part(slot)
      if (!p?.holder || !p.auto) continue
      const baseP = this.part('base')
      const legsP = this.part('legs')
      const torsoP = this.part('torso')
      const base = baseP?.holder ? this.boxOf(baseP) : null
      const legs = legsP?.holder ? this.boxOf(legsP) : null
      const torso = torsoP?.holder ? this.boxOf(torsoP) : null
      this.fitSize(p, legs, torso)
      const size = this.boxOf(p).getSize(new THREE.Vector3())
      const ground = base ? base.max.z - 0.5 : 0
      if (slot === 'base') this.moveTo(p, { cx: 0, cy: 0, minZ: 0 })
      if (slot === 'legs') this.moveTo(p, { cx: 0, cy: 0, minZ: ground })
      if (slot === 'torso') {
        if (legs) {
          const lc = legs.getCenter(new THREE.Vector3())
          this.moveTo(p, { cx: lc.x, cy: lc.y, minZ: legs.max.z - size.z * 0.18 })
        } else this.moveTo(p, { cx: 0, cy: 0, minZ: ground })
      }
      if (!torso) {
        if (slot !== 'base' && slot !== 'legs' && slot !== 'torso') this.moveTo(p, { cx: 0, cy: 0, minZ: ground })
        continue
      }
      const tc = torso.getCenter(new THREE.Vector3())
      const ts = torso.getSize(new THREE.Vector3())
      if (slot === 'head') this.moveTo(p, { cx: tc.x, cy: tc.y - ts.y * 0.08, minZ: torso.max.z - size.z * 0.45 })
      if (slot === 'backpack')
        this.moveTo(p, { cx: tc.x, minY: torso.max.y - size.y * 0.35, cz: torso.max.z - ts.z * 0.4 })
      if (slot === 'armR')
        this.moveTo(p, { maxX: torso.min.x + size.x * 0.3, cy: tc.y, maxZ: torso.max.z + ts.z * 0.02 })
      if (slot === 'armL')
        this.moveTo(p, { minX: torso.max.x - size.x * 0.3, cy: tc.y, maxZ: torso.max.z + ts.z * 0.02 })
      if (slot === 'padR')
        this.moveTo(p, { maxX: torso.min.x + size.x * 0.25, cy: tc.y, maxZ: torso.max.z + size.z * 0.15 })
      if (slot === 'padL')
        this.moveTo(p, { minX: torso.max.x - size.x * 0.25, cy: tc.y, maxZ: torso.max.z + size.z * 0.15 })
      if (slot === 'weapon') {
        const armP = this.part('armR')
        const arm = armP?.holder ? this.boxOf(armP) : torso
        this.moveTo(p, { cx: arm.min.x, maxY: arm.min.y, cz: arm.min.z + (arm.max.z - arm.min.z) * 0.2 })
      }
    }
    this.invalidate()
  }

  frame() {
    const placed = this.parts.filter((p) => p.holder)
    if (!placed.length) return
    const b = new THREE.Box3()
    for (const p of placed) b.union(this.boxOf(p))
    const c = b.getCenter(new THREE.Vector3())
    const rad = b.getSize(new THREE.Vector3()).length() / 2 || 10
    const d = (rad / Math.sin(THREE.MathUtils.degToRad(15))) * 1.15
    this.camera.position.copy(c).addScaledVector(new THREE.Vector3(0.45, -0.85, 0.28).normalize(), d)
    this.camera.near = rad / 100
    this.camera.far = d + rad * 30
    this.camera.updateProjectionMatrix()
    this.orbit.target.copy(c)
    this.orbit.update()
    this.invalidate()
  }

  // ── Auswahl und Werkzeuge ──────────────────────────────────────────────

  select(slot: SlotId | null) {
    if (this.snap) this.endSnap()
    this.sel?.material?.emissive.set(0)
    this.sel = slot ? (this.part(slot) ?? null) : null
    this.surface = false
    if (this.sel?.holder) {
      this.tc.attach(this.sel.holder)
      this.sel.material?.emissive.set(0x2a2110)
    } else this.tc.detach()
    this.opts.onChange()
    this.invalidate()
  }

  setMode(mode: Mode) {
    this.tc.setMode(mode)
    this.mode = mode
    this.opts.onChange()
    this.invalidate()
  }

  /** 90° um eine Weltachse drehen (Teile liegen zum Drucken oft auf der Seite) */
  turn(axis: 'x' | 'y' | 'z') {
    const h = this.sel?.holder
    if (!h || !this.sel) return
    const v = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) }[axis]
    h.rotateOnWorldAxis(v, Math.PI / 2)
    h.updateMatrixWorld(true)
    if (this.sel.auto) this.layout()
    this.commit()
    this.invalidate()
  }

  mirror() {
    if (!this.sel?.holder) return
    this.sel.holder.scale.x *= -1
    this.sel.auto = false
    this.commit()
    this.invalidate()
  }

  autoPlace() {
    if (!this.sel?.holder) return
    this.sel.auto = true
    this.sel.holder.quaternion.identity()
    this.sel.holder.scale.setScalar(this.sel.info?.scaleFix?.factor ?? 1)
    this.layout()
    this.commit()
  }

  toggleSurface() {
    this.surface = !this.surface
    this.opts.onChange()
  }

  setColors(on: boolean) {
    this.colors = on
    for (const p of this.parts) p.material?.color.set(on ? COLORS[p.slot] : CLAY)
    this.opts.onChange()
    this.invalidate()
  }

  private setHint(text: string) {
    this.hint = text
    this.opts.onChange()
  }

  private pick(ev: PointerEvent, only?: Part[]) {
    const r = this.renderer.domElement.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(
      new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, (-(ev.clientY - r.top) / r.height) * 2 + 1),
      this.camera,
    )
    const pool = (only ?? this.parts.filter((p) => p.holder && (!this.surface || p !== this.sel))).map(
      (p) => p.holder as THREE.Object3D,
    )
    return ray.intersectObjects(pool, true)[0] ?? null
  }

  private click(ev: PointerEvent, at: { x: number; y: number }) {
    if (Math.hypot(ev.clientX - at.x, ev.clientY - at.y) > 4 || this.tc.dragging) return
    if (this.snap) {
      const target = this.snap.from ? this.parts.filter((p) => p.holder && p !== this.sel) : this.sel ? [this.sel] : []
      const got = this.pick(ev, target)
      if (got) this.snapClick(got)
      return
    }
    const hit = this.pick(ev)
    if (this.surface && this.sel?.holder && hit) {
      this.sel.holder.position.copy(hit.point)
      this.sel.auto = false
      this.surface = false
      this.commit()
      this.invalidate()
      return
    }
    if (hit) {
      let o: THREE.Object3D | null = hit.object
      while (o && !o.userData.slot) o = o.parent
      if (o) this.select(o.userData.slot as SlotId)
    } else this.select(null)
  }

  private key(ev: KeyboardEvent) {
    const typing = /INPUT|SELECT|TEXTAREA/.test((document.activeElement as HTMLElement | null)?.tagName ?? '')
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && /^[zy]$/i.test(ev.key)) {
      if (typing || document.querySelector('[data-kitbash-picker]')) return
      ev.preventDefault()
      void this.undo(ev.key.toLowerCase() === 'y' || ev.shiftKey)
      return
    }
    if (ev.ctrlKey || ev.metaKey || typing) return
    const mode = ({ w: 'translate', e: 'rotate', r: 'scale' } as const)[ev.key.toLowerCase() as 'w' | 'e' | 'r']
    if (mode) this.setMode(mode)
    if (ev.key === 'Escape') this.select(null)
  }

  // ── Andocken an Verbindungsflächen ─────────────────────────────────────

  /** Wo ein Klick gelandet ist, eingerastet auf eine erkannte ebene Verbindungsfläche, wenn eine nah ist */
  private contact(hit: THREE.Intersection) {
    let o: THREE.Object3D | null = hit.object
    while (o && !o.userData.slot) o = o.parent
    const p = this.part(o?.userData.slot as SlotId)
    const local = hit.object.worldToLocal(hit.point.clone())
    const near = (p?.sockets ?? [])
      .map((s) => ({ s, d: local.distanceTo(new THREE.Vector3(...s.c)) }))
      .filter((x) => x.d < Math.max(x.s.r * 1.4, 0.5))
      .sort((a, b) => a.d - b.d)[0]
    const point = near ? hit.object.localToWorld(new THREE.Vector3(...near.s.c)) : hit.point.clone()
    const normal = (near ? new THREE.Vector3(...near.s.n) : (hit.face?.normal.clone() ?? new THREE.Vector3(0, 0, 1)))
      .transformDirection(hit.object.matrixWorld)
      .normalize()
    return { point, normal, snapped: Boolean(near) }
  }

  private marker(pos: THREE.Vector3) {
    const size = this.camera.position.distanceTo(pos) * 0.006
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(size, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffd54a, depthTest: false }),
    )
    m.renderOrder = 5
    m.position.copy(pos)
    this.scene.add(m)
    return m
  }

  private endSnap() {
    this.snap?.dot?.removeFromParent()
    this.snap = null
    this.tc.enabled = true
    this.setHint(HINT)
    this.invalidate()
  }

  private snapClick(hit: THREE.Intersection) {
    if (!this.snap || !this.sel?.holder) return
    const c = this.contact(hit)
    if (!this.snap.from) {
      this.snap.from = c
      this.snap.dot = this.marker(c.point)
      this.setHint(
        `Jetzt die Stelle an einem anderen Teil anklicken, wo es andocken soll.${c.snapped ? ' Auf eine ebene Verbindungsfläche eingerastet.' : ''}`,
      )
      this.invalidate()
      return
    }
    const h0 = this.sel.holder
    const from = this.snap.from
    const q = new THREE.Quaternion().setFromUnitVectors(from.normal, c.normal.clone().negate())
    h0.quaternion.premultiply(q)
    const moved = from.point.clone().sub(h0.position).applyQuaternion(q).add(h0.position)
    h0.position.add(c.point.clone().sub(moved))
    h0.updateMatrixWorld(true)
    this.sel.auto = false
    this.endSnap()
    this.commit()
  }

  async startSnap() {
    if (this.snap) {
      this.endSnap()
      return
    }
    if (!this.sel) return
    this.snap = {}
    this.surface = false
    this.tc.enabled = false // die Griffe dürfen die Klicks nicht abfangen
    this.setHint('Verbindungsflächen werden gesucht …')
    await Promise.all(
      this.parts
        .filter((p) => p.holder && !p.sockets)
        .map(async (p) => {
          try {
            p.sockets = await this.opts.sockets(p.id)
          } catch {
            p.sockets = []
          }
        }),
    )
    if (this.snap && this.sel)
      this.setHint(`Klicke die Kontaktstelle an ${slotLabel(this.sel.slot)}, z. B. den Zapfen oder das flache Ende.`)
  }

  // ── Maßstabsfigur, Vorschaubild, Export ────────────────────────────────

  /** Eine Figur in Space-Marine-Größe (43 mm) neben dem Bau */
  toggleFigure() {
    if (this.figure) {
      this.scene.remove(this.figure)
      this.figure.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose()
          ;(o.material as THREE.Material).dispose()
        }
      })
      this.figure = null
      this.opts.onChange()
      this.invalidate()
      return
    }
    const H = 43
    const mat = new THREE.MeshStandardMaterial({ color: 0x5b6472, roughness: 0.8 })
    const g = new THREE.Group()
    const add = (geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0) => {
      const m = new THREE.Mesh(geo, mat)
      m.position.set(x, y, z)
      m.rotation.x = rx
      g.add(m)
    }
    add(new THREE.CylinderGeometry(16, 16, 3.5, 32), 0, 0, 1.75, Math.PI / 2)
    add(new THREE.CapsuleGeometry(3.4, 11, 4, 12), -4.5, 0, 12, Math.PI / 2)
    add(new THREE.CapsuleGeometry(3.4, 11, 4, 12), 4.5, 0, 12, Math.PI / 2)
    add(new THREE.BoxGeometry(17, 9, 14), 0, 0, 27)
    add(new THREE.SphereGeometry(4.6, 16, 12), 0, 0, H - 4.6)
    add(new THREE.SphereGeometry(5.5, 16, 12), -11, 0, 32)
    add(new THREE.SphereGeometry(5.5, 16, 12), 11, 0, 32)
    const placed = this.parts.filter((p) => p.holder)
    const b = new THREE.Box3()
    for (const p of placed) b.union(this.boxOf(p))
    g.position.set((placed.length ? b.max.x : 0) + 26, 0, 0)
    this.figure = g
    this.scene.add(g)
    this.opts.onChange()
    this.invalidate()
  }

  /** Quadratisches PNG der aktuellen Ansicht (ohne Griffe und Raster) */
  thumbnail(size = 384): string {
    const helper = this.tc.getHelper()
    helper.visible = false
    this.grid.visible = false
    this.sel?.material?.emissive.set(0)
    this.renderer.render(this.scene, this.camera)
    const src = this.renderer.domElement
    const c = document.createElement('canvas')
    c.width = size
    c.height = size
    const s = Math.min(src.width, src.height)
    c.getContext('2d')?.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, size, size)
    helper.visible = true
    this.grid.visible = true
    this.sel?.material?.emissive.set(0x2a2110)
    this.invalidate()
    return c.toDataURL('image/png')
  }

  /** Matrizen für den Export: Original-Koordinaten der Datei -> Lage in der Szene */
  baked(): { fileId: number; slot: string; matrix: number[] }[] {
    return this.parts
      .filter((p) => p.holder && p.pivot)
      .map((p) => {
        const holder = p.holder as THREE.Group
        const pivot = p.pivot as THREE.Vector3
        holder.updateMatrix()
        const m = new THREE.Matrix4()
          .copy(holder.matrix)
          .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
        return { fileId: p.id, slot: p.slot, matrix: m.toArray() }
      })
  }

  get stageElement() {
    return this.stage
  }
}
