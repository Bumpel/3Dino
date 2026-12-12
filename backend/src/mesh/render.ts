/**
 * Software-Renderer: ersetzt Blender aus der Desktop-App. Zeichnet ein Mesh aus sechs Richtungen
 * (schräg, vorne, hinten, links, rechts, oben) als "Sheet" 3×2 und eine größere Schrägansicht als Vorschaubild.
 *
 * Konvention wie in der Desktop-App: Z oben, das Modell schaut nach -Y (vorne), seine rechte Seite liegt bei -X.
 * Jede Kachel ist orthografisch und zeigt die größere Seite des Modells mit 10 % Rand – darauf verlassen sich
 * der Größenvergleich und der Plattenplaner.
 */
import type { Triangles } from './triangles.ts'

export const VIEWS = [
  { name: 'hero', azimuth: 35, elevation: 18 },
  { name: 'front', azimuth: 0, elevation: 0 },
  { name: 'back', azimuth: 180, elevation: 0 },
  { name: 'left', azimuth: -90, elevation: 0 },
  { name: 'right', azimuth: 90, elevation: 0 },
  { name: 'top', azimuth: 0, elevation: 89.9 },
] as const

const BG = [10, 12, 15]
const CLAY = [185, 180, 169]

export interface RenderedView {
  /** Graustufen der Kachel (für den Ähnlichkeitsvektor), size × size */
  gray: Uint8Array
  rgb: Uint8Array
  size: number
}

interface Frame {
  right: number[]
  up: number[]
  forward: number[]
}

/** Blickrichtung: Kamera kreist um Z (Azimut, 0 = vorne bei -Y) und hebt sich (Elevation) */
function frame(azimuthDeg: number, elevationDeg: number): Frame {
  const a = (azimuthDeg * Math.PI) / 180
  const e = (elevationDeg * Math.PI) / 180
  // Kameraposition auf einer Kugel; forward zeigt von der Kamera zum Modell
  const pos = [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)]
  const forward = pos.map((p) => -p)
  const worldUp = [0, 0, 1]
  const cross = (u: number[], v: number[]) => [
    (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
    (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
    (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
  ]
  const norm = (v: number[]) => {
    const l = Math.hypot(...v) || 1
    return v.map((x) => x / l)
  }
  const right = norm(cross(forward, worldUp))
  const up = norm(cross(right, forward))
  return { right, up, forward }
}

/**
 * Zeichnet eine Ansicht mit Z-Puffer und flacher Schattierung (beidseitig, weil Normalen oft falsch sind).
 * supersample 2 = intern doppelt so groß, dann verkleinert: glattere Kanten.
 */
export function renderView(
  tris: Triangles,
  view: { azimuth: number; elevation: number },
  size: number,
  supersample = 2,
): RenderedView {
  const S = size * supersample
  const { right, up, forward } = frame(view.azimuth, view.elevation)
  const n = tris.length / 9
  // Projektion aller Ecken in Kamerakoordinaten
  const px = new Float32Array(n * 3)
  const py = new Float32Array(n * 3)
  const pz = new Float32Array(n * 3)
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (let i = 0; i < n * 3; i++) {
    const x = tris[i * 3] ?? 0
    const y = tris[i * 3 + 1] ?? 0
    const z = tris[i * 3 + 2] ?? 0
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))) {
      px[i] = Number.NaN
      continue
    }
    const a = x * (right[0] ?? 0) + y * (right[1] ?? 0) + z * (right[2] ?? 0)
    const b = x * (up[0] ?? 0) + y * (up[1] ?? 0) + z * (up[2] ?? 0)
    px[i] = a
    py[i] = b
    pz[i] = x * (forward[0] ?? 0) + y * (forward[1] ?? 0) + z * (forward[2] ?? 0)
    if (a < minX) minX = a
    if (a > maxX) maxX = a
    if (b < minY) minY = b
    if (b > maxY) maxY = b
  }
  const color = new Uint8Array(S * S * 3)
  for (let i = 0; i < S * S; i++) color.set(BG, i * 3)
  const depth = new Float32Array(S * S).fill(Infinity)
  if (Number.isFinite(minX)) {
    const span = Math.max(maxX - minX, maxY - minY, 1e-6) * 1.1
    const scale = S / span
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const sx = (v: number) => (v - cx) * scale + S / 2
    const sy = (v: number) => S / 2 - (v - cy) * scale
    // Licht aus Kamerasicht: Hauptlicht schräg von oben, Fülllicht von unten
    const light = [0.35, 0.55, -0.76]
    for (let t = 0; t < n; t++) {
      const i0 = t * 3
      const x0 = px[i0] ?? Number.NaN
      const x1 = px[i0 + 1] ?? Number.NaN
      const x2 = px[i0 + 2] ?? Number.NaN
      if (Number.isNaN(x0) || Number.isNaN(x1) || Number.isNaN(x2)) continue
      const ax = sx(x0)
      const ay = sy(py[i0] ?? 0)
      const bx = sx(x1)
      const by = sy(py[i0 + 1] ?? 0)
      const cxp = sx(x2)
      const cyp = sy(py[i0 + 2] ?? 0)
      const area = (bx - ax) * (cyp - ay) - (by - ay) * (cxp - ax)
      if (Math.abs(area) < 1e-12) continue
      // Normale in Kamerakoordinaten
      const ux = x1 - x0
      const uy = (py[i0 + 1] ?? 0) - (py[i0] ?? 0)
      const uz = (pz[i0 + 1] ?? 0) - (pz[i0] ?? 0)
      const vx = x2 - x0
      const vy = (py[i0 + 2] ?? 0) - (py[i0] ?? 0)
      const vz = (pz[i0 + 2] ?? 0) - (pz[i0] ?? 0)
      let nx = uy * vz - uz * vy
      let ny = uz * vx - ux * vz
      let nz = ux * vy - uy * vx
      const nl = Math.hypot(nx, ny, nz) || 1
      nx /= nl
      ny /= nl
      nz /= nl
      if (nz > 0) {
        nx = -nx
        ny = -ny
        nz = -nz
      }
      const diffuse = Math.max(0, nx * (light[0] ?? 0) + ny * (light[1] ?? 0) + nz * (light[2] ?? 0))
      const shade = 0.28 + 0.62 * diffuse + 0.18 * Math.max(0, -nz)
      const r = Math.min(255, (CLAY[0] ?? 0) * shade)
      const g = Math.min(255, (CLAY[1] ?? 0) * shade)
      const b = Math.min(255, (CLAY[2] ?? 0) * shade)
      const minPX = Math.max(0, Math.floor(Math.min(ax, bx, cxp)))
      const maxPX = Math.min(S - 1, Math.ceil(Math.max(ax, bx, cxp)))
      const minPY = Math.max(0, Math.floor(Math.min(ay, by, cyp)))
      const maxPY = Math.min(S - 1, Math.ceil(Math.max(ay, by, cyp)))
      const z0 = pz[i0] ?? 0
      const z1 = pz[i0 + 1] ?? 0
      const z2 = pz[i0 + 2] ?? 0
      for (let y = minPY; y <= maxPY; y++) {
        const fy = y + 0.5
        for (let x = minPX; x <= maxPX; x++) {
          const fx = x + 0.5
          const w0 = ((bx - fx) * (cyp - fy) - (by - fy) * (cxp - fx)) / area
          const w1 = ((cxp - fx) * (ay - fy) - (cyp - fy) * (ax - fx)) / area
          const w2 = 1 - w0 - w1
          if (w0 < 0 || w1 < 0 || w2 < 0) continue
          const z = w0 * z0 + w1 * z1 + w2 * z2
          const p = y * S + x
          if (z >= (depth[p] ?? Infinity)) continue
          depth[p] = z
          color[p * 3] = r
          color[p * 3 + 1] = g
          color[p * 3 + 2] = b
        }
      }
    }
  }
  // verkleinern (Mittelwert der Pixelblöcke)
  const rgb = new Uint8Array(size * size * 3)
  const gray = new Uint8Array(size * size)
  const ss = supersample * supersample
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let dy = 0; dy < supersample; dy++) {
        for (let dx = 0; dx < supersample; dx++) {
          const p = ((y * supersample + dy) * S + x * supersample + dx) * 3
          r += color[p] ?? 0
          g += color[p + 1] ?? 0
          b += color[p + 2] ?? 0
        }
      }
      const o = y * size + x
      rgb[o * 3] = r / ss
      rgb[o * 3 + 1] = g / ss
      rgb[o * 3 + 2] = b / ss
      gray[o] = (r + g + b) / (3 * ss)
    }
  }
  return { gray, rgb, size }
}

/** Sechs Ansichten als ein Bild: 3 Spalten × 2 Zeilen (Reihenfolge wie VIEWS) */
export function renderSheet(
  tris: Triangles,
  tile = 256,
): { rgb: Uint8Array; width: number; height: number; views: RenderedView[] } {
  const views = VIEWS.map((v) => renderView(tris, v, tile))
  const width = tile * 3
  const height = tile * 2
  const rgb = new Uint8Array(width * height * 3)
  views.forEach((v, i) => {
    const ox = (i % 3) * tile
    const oy = Math.floor(i / 3) * tile
    for (let y = 0; y < tile; y++) {
      rgb.set(v.rgb.subarray(y * tile * 3, (y + 1) * tile * 3), ((oy + y) * width + ox) * 3)
    }
  })
  return { rgb, width, height, views }
}

/** Bild in Graustufen auf size × size verkleinern (für Ähnlichkeit) */
export function downsample(gray: Uint8Array, from: number, to: number): Float32Array {
  const out = new Float32Array(to * to)
  const k = from / to
  for (let y = 0; y < to; y++) {
    for (let x = 0; x < to; x++) {
      let sum = 0
      let cnt = 0
      for (let yy = Math.floor(y * k); yy < Math.floor((y + 1) * k); yy++) {
        for (let xx = Math.floor(x * k); xx < Math.floor((x + 1) * k); xx++) {
          sum += gray[yy * from + xx] ?? 0
          cnt++
        }
      }
      out[y * to + x] = cnt ? sum / cnt : 0
    }
  }
  return out
}

/**
 * Formvektor für „Mehr wie dieses“ (Port von pipeline/similar.py): Silhouetten aller sechs Ansichten (16×16),
 * Oberflächendetail der Schrägansicht (32×32) und die Proportionen. Ähnlichkeit = Skalarprodukt.
 */
export function similarityVector(views: RenderedView[], size: { x: number; y: number; z: number }): number[] {
  const sil: number[] = []
  for (const v of views) for (const g of downsample(v.gray, v.size, 16)) sil.push(g > 40 ? 1 : 0)
  const hero = views[0]
  const detail = hero ? Array.from(downsample(hero.gray, hero.size, 32), (g) => g / 255) : []
  const mean = detail.reduce((a, b) => a + b, 0) / (detail.length || 1)
  const centred = detail.map((d) => d - mean)
  const unit = (a: number[]) => {
    const l = Math.hypot(...a) + 1e-6
    return a.map((x) => x / l)
  }
  const dims = [size.x, size.y, size.z].sort((a, b) => a - b)
  const top = Math.max(dims[2] ?? 1, 1e-6)
  const prop = [(dims[0] ?? 0) / top, (dims[1] ?? 0) / top]
  const v = [...unit(sil).map((x) => x * 0.7), ...unit(centred).map((x) => x * 0.6), ...prop.map((x) => x * 0.35)]
  return unit(v).map((x) => Math.round(x * 10000) / 10000)
}
