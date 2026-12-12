/**
 * Plattenplaner (Port aus der Desktop-App): packt die Druckliste auf die Druckplatte eines Druckers.
 * Grundflächen sind Begrenzungsrechtecke, das Ergebnis ist also eine sichere Schätzung: Ein Slicer bekommt
 * die Teile meist etwas dichter zusammen.
 */
export type Orientation = 'stored' | 'flat' | 'up'

export interface PlannerSettings {
  printer: string
  spacing: number
  margin: number
  extraZ: number
  orient: Orientation
  layer: number
  sec: number
  /** Preis pro Liter Harz */
  price: number
  /** Größenkorrekturen anwenden */
  fixes: boolean
  custom: { x: number; y: number; z: number }
  /** Kopien je Datei-ID */
  qty: Record<string, number>
}

export const PLANNER_DEFAULTS: PlannerSettings = {
  printer: 's4u16',
  spacing: 2,
  margin: 3,
  extraZ: 5,
  orient: 'stored',
  layer: 0.05,
  sec: 6,
  price: 30,
  fixes: false,
  custom: { x: 200, y: 120, z: 200 },
  qty: {},
}
export const MAX_COPIES = 500

export interface PlanItem {
  id: number
  title: string
  size: { x: number; y: number; z: number } | null
  volumeMm3: number | null
  scaleFactor: number | null
}

const atLeast = (v: unknown, min: number, fallback: number) => {
  const n = v === '' || v == null ? Number.NaN : Number(v)
  return Number.isFinite(n) ? Math.max(min, n) : fallback
}

/** Eingetippte oder gespeicherte Werte können alles sein. Negativer Rand oder Abstand würde Platz vortäuschen. */
export function saneSettings(raw: Partial<PlannerSettings>): PlannerSettings {
  const s = { ...PLANNER_DEFAULTS, ...raw }
  const c: Partial<PlannerSettings['custom']> = s.custom ?? {}
  const d = PLANNER_DEFAULTS
  return {
    ...s,
    orient: ['stored', 'flat', 'up'].includes(s.orient) ? s.orient : 'stored',
    spacing: atLeast(s.spacing, 0, d.spacing),
    margin: atLeast(s.margin, 0, d.margin),
    extraZ: atLeast(s.extraZ, 0, d.extraZ),
    layer: atLeast(s.layer, 0.01, d.layer),
    sec: atLeast(s.sec, 0.5, d.sec),
    price: atLeast(s.price, 0, d.price),
    qty: s.qty ?? {},
    custom: { x: atLeast(c.x, 1, d.custom.x), y: atLeast(c.y, 1, d.custom.y), z: atLeast(c.z, 1, d.custom.z) },
  }
}

export const copiesOf = (s: PlannerSettings, id: number) =>
  Math.min(MAX_COPIES, Math.round(atLeast(s.qty[String(id)], 0, 1)))

interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export interface Placed extends Rect {
  rot: boolean
  job: Job
}
interface Job {
  m: PlanItem
  f: { w: number; d: number; z: number }
  a: number
  b: number
}

/** MaxRects mit "best short side fit" */
export class Bin {
  free: Rect[]
  used: Placed[] = []
  readonly w: number
  readonly d: number
  constructor(w: number, d: number) {
    this.w = w
    this.d = d
    this.free = [{ x: 0, y: 0, w, h: d }]
  }
  find(w: number, d: number): (Rect & { rot: boolean }) | null {
    let best: (Rect & { rot: boolean }) | null = null
    let score = Number.POSITIVE_INFINITY
    for (const f of this.free) {
      for (const [a, b, rot] of [
        [w, d, false],
        [d, w, true],
      ] as const) {
        if (a <= f.w && b <= f.h) {
          const s = Math.min(f.w - a, f.h - b)
          if (s < score) {
            score = s
            best = { x: f.x, y: f.y, w: a, h: b, rot }
          }
        }
      }
    }
    return best
  }
  place(r: Placed): void {
    const out: Rect[] = []
    for (const f of this.free) {
      if (r.x >= f.x + f.w || r.x + r.w <= f.x || r.y >= f.y + f.h || r.y + r.h <= f.y) {
        out.push(f)
        continue
      }
      if (r.x > f.x) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h })
      if (r.x + r.w < f.x + f.w) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - r.x - r.w, h: f.h })
      if (r.y > f.y) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y })
      if (r.y + r.h < f.y + f.h) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - r.y - r.h })
    }
    this.free = out.filter(
      (a, i) =>
        !out.some(
          (b, j) =>
            i !== j &&
            a.x >= b.x &&
            a.y >= b.y &&
            a.x + a.w <= b.x + b.w &&
            a.y + a.h <= b.y + b.h &&
            (j < i || a.w !== b.w || a.h !== b.h || a.x !== b.x || a.y !== b.y),
        ),
    )
    this.used.push(r)
  }
  clone(): Bin {
    const b = new Bin(this.w, this.d)
    b.free = this.free.map((f) => ({ ...f }))
    return b
  }
}

export function footprint(m: PlanItem, s: PlannerSettings) {
  const k = s.fixes && m.scaleFactor ? m.scaleFactor : 1
  const size = m.size ?? { x: 0, y: 0, z: 0 }
  const d = [size.x * k, size.y * k, size.z * k]
  if (s.orient === 'flat') {
    const a = [...d].sort((p, q) => q - p) as [number, number, number]
    return { w: a[0], d: a[1], z: a[2] }
  }
  if (s.orient === 'up') {
    const a = [...d].sort((p, q) => p - q) as [number, number, number]
    return { w: a[1], d: a[0], z: a[2] }
  }
  return { w: d[0] ?? 0, d: d[1] ?? 0, z: d[2] ?? 0 }
}

export interface Plate {
  bin: Bin
  failA: number
  failB: number
  tallest: number
  area: number
  fill: number
  ml: number
  hours: number
  /** wie viele 32-mm-Bases noch daraufpassen würden */
  more: number
}

export interface PlanResult {
  plates: Plate[]
  tooBig: { m: PlanItem; f: { w: number; d: number; z: number }; n: number; why: string }[]
  unknown: { m: PlanItem; n: number }[]
  W: number
  D: number
  Z: number
  count: number
  tooBigCount: number
}

export function plan(
  items: PlanItem[],
  printer: { x: number; y: number; z: number },
  raw: Partial<PlannerSettings>,
): PlanResult {
  const s = saneSettings(raw)
  const W = printer.x - 2 * s.margin
  const D = printer.y - 2 * s.margin
  const Z = printer.z - s.extraZ
  const jobs: Job[] = []
  const tooBig: PlanResult['tooBig'] = []
  const unknown: PlanResult['unknown'] = []
  for (const m of items) {
    const n = copiesOf(s, m.id)
    if (!m.size) {
      if (n) unknown.push({ m, n })
      continue
    }
    const f = footprint(m, s)
    const a = f.w + s.spacing
    const b = f.d + s.spacing
    const fits = (a <= W + s.spacing && b <= D + s.spacing) || (b <= W + s.spacing && a <= D + s.spacing)
    if (!fits || f.z > Z) {
      if (n)
        tooBig.push({
          m,
          f,
          n,
          why:
            f.z > Z
              ? `${f.z.toFixed(1)} mm hoch, dieser Drucker schafft ${Math.max(0, Z).toFixed(1)} mm`
              : `Grundfläche ${f.w.toFixed(1)} × ${f.d.toFixed(1)} mm ist zu groß`,
        })
      continue
    }
    for (let i = 0; i < n; i++) jobs.push({ m, f, a, b })
  }
  jobs.sort((x, y) => y.a * y.b - x.a * x.b)
  const plates: Plate[] = []
  for (const j of jobs) {
    let done = false
    for (const pl of plates) {
      if (j.a >= pl.failA && j.b >= pl.failB) continue // etwas nicht Größeres passte schon nicht mehr
      const r = pl.bin.find(j.a, j.b)
      if (r) {
        pl.bin.place({ ...r, job: j })
        done = true
        break
      }
      pl.failA = j.a
      pl.failB = j.b
    }
    if (!done) {
      const bin = new Bin(W + s.spacing, D + s.spacing)
      const r = bin.find(j.a, j.b)
      if (r) bin.place({ ...r, job: j })
      plates.push({ bin, failA: Infinity, failB: Infinity, tallest: 0, area: 0, fill: 0, ml: 0, hours: 0, more: 0 })
    }
  }
  for (const pl of plates) {
    const u = pl.bin.used
    pl.tallest = Math.max(...u.map((r) => r.job.f.z))
    pl.area = u.reduce((a, r) => a + r.job.f.w * r.job.f.d, 0)
    pl.fill = pl.area / (W * D)
    pl.ml = u.reduce((a, r) => {
      const k = s.fixes && r.job.m.scaleFactor ? r.job.m.scaleFactor ** 3 : 1
      return a + ((r.job.m.volumeMm3 ?? 0) * k) / 1000
    }, 0)
    const layers = (pl.tallest + s.extraZ) / s.layer
    pl.hours = (layers * s.sec) / 3600
    const probe = pl.bin.clone()
    let more = 0
    let r = probe.find(32 + s.spacing, 32 + s.spacing)
    while (more < 300 && r) {
      probe.place({
        ...r,
        job: {
          m: { id: 0, title: '', size: null, volumeMm3: null, scaleFactor: null },
          f: { w: 0, d: 0, z: 0 },
          a: 0,
          b: 0,
        },
      })
      more++
      r = probe.find(32 + s.spacing, 32 + s.spacing)
    }
    pl.more = more
  }
  return { plates, tooBig, unknown, W, D, Z, count: jobs.length, tooBigCount: tooBig.reduce((t, x) => t + x.n, 0) }
}
