/**
 * Verbindungsflächen eines Teils für „Andocken“ im Kitbash (Port von hobby.sockets): große, ebene Flächen
 * mit gleicher Richtung und gleichem Abstand werden gesammelt; Mitte, Normale und Radius gehen an den Browser.
 */
import type { Triangles } from './triangles.ts'

export interface Socket {
  c: [number, number, number]
  n: [number, number, number]
  r: number
}

export function findSockets(tris: Triangles, max = 10): Socket[] {
  const n = tris.length / 9
  let lo = [Infinity, Infinity, Infinity]
  let hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < tris.length; i += 3) {
    lo = lo.map((l, k) => Math.min(l, tris[i + k] ?? 0))
    hi = hi.map((h, k) => Math.max(h, tris[i + k] ?? 0))
  }
  const span = Math.hypot(...hi.map((h, k) => h - (lo[k] ?? 0))) || 1
  const groups = new Map<string, { area: number; c: number[]; n: number[] }>()
  let total = 0
  for (let t = 0; t < n; t++) {
    const o = t * 9
    const p = (k: number) => tris[o + k] ?? 0
    const ux = p(3) - p(0)
    const uy = p(4) - p(1)
    const uz = p(5) - p(2)
    const vx = p(6) - p(0)
    const vy = p(7) - p(1)
    const vz = p(8) - p(2)
    const cx = uy * vz - uz * vy
    const cy = uz * vx - ux * vz
    const cz = ux * vy - uy * vx
    const len = Math.hypot(cx, cy, cz)
    const area = len / 2
    if (area <= 1e-9) continue
    total += area
    const nx = cx / len
    const ny = cy / len
    const nz = cz / len
    const mx = (p(0) + p(3) + p(6)) / 3
    const my = (p(1) + p(4) + p(7)) / 3
    const mz = (p(2) + p(5) + p(8)) / 3
    const d = Math.round((nx * mx + ny * my + nz * mz) / (span * 0.004))
    const key = `${Math.round(nx * 12)},${Math.round(ny * 12)},${Math.round(nz * 12)},${d}`
    const g = groups.get(key) ?? { area: 0, c: [0, 0, 0], n: [0, 0, 0] }
    g.area += area
    g.c = [(g.c[0] ?? 0) + mx * area, (g.c[1] ?? 0) + my * area, (g.c[2] ?? 0) + mz * area]
    g.n = [(g.n[0] ?? 0) + nx * area, (g.n[1] ?? 0) + ny * area, (g.n[2] ?? 0) + nz * area]
    groups.set(key, g)
  }
  const out: Socket[] = []
  for (const g of [...groups.values()].sort((a, b) => b.area - a.area).slice(0, max)) {
    if (g.area < total * 0.004) break
    const nl = Math.hypot(...g.n) || 1
    const r4 = (x: number) => Math.round(x * 10000) / 10000
    out.push({
      c: [r4((g.c[0] ?? 0) / g.area), r4((g.c[1] ?? 0) / g.area), r4((g.c[2] ?? 0) / g.area)],
      n: [r4((g.n[0] ?? 0) / nl), r4((g.n[1] ?? 0) / nl), r4((g.n[2] ?? 0) / nl)],
      r: Math.round(Math.sqrt(g.area / Math.PI) * 1000) / 1000,
    })
  }
  return out
}
