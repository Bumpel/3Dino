/**
 * Vereinfachte Kopie eines Netzes für Szenen mit vielen Teilen (Port von mmcore.lite_stl):
 * Ecken, die in dieselbe Gitterzelle fallen, werden zusammengelegt. Ganze Kits haben schnell 50 Millionen Dreiecke,
 * weit mehr als ein Browser auf einmal zeichnen kann.
 */
import type { Triangles } from './triangles.ts'

export function simplify(tris: Triangles, target: number): Triangles {
  const n = tris.length / 9
  if (n <= target) return tris
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  let area = 0
  for (let t = 0; t < n; t++) {
    const o = t * 9
    for (let k = 0; k < 9; k++) {
      const v = tris[o + k] ?? 0
      const a = k % 3
      if (v < (lo[a] ?? 0)) lo[a] = v
      if (v > (hi[a] ?? 0)) hi[a] = v
    }
    const ux = (tris[o + 3] ?? 0) - (tris[o] ?? 0)
    const uy = (tris[o + 4] ?? 0) - (tris[o + 1] ?? 0)
    const uz = (tris[o + 5] ?? 0) - (tris[o + 2] ?? 0)
    const vx = (tris[o + 6] ?? 0) - (tris[o] ?? 0)
    const vy = (tris[o + 7] ?? 0) - (tris[o + 1] ?? 0)
    const vz = (tris[o + 8] ?? 0) - (tris[o + 2] ?? 0)
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }
  const extent = Math.max(...hi.map((h, i) => h - (lo[i] ?? 0)))
  let cell = Math.max(Math.sqrt((2 * area) / target), extent / 2000, 1e-6)
  for (let attempt = 0; attempt < 6; attempt++) {
    const dims = hi.map((h, i) => Math.ceil((h - (lo[i] ?? 0)) / cell) + 2)
    const cellOf = (x: number, y: number, z: number) =>
      Math.floor((x - (lo[0] ?? 0)) / cell) +
      (dims[0] ?? 1) * (Math.floor((y - (lo[1] ?? 0)) / cell) + (dims[1] ?? 1) * Math.floor((z - (lo[2] ?? 0)) / cell))
    const ids = new Map<number, number>()
    const sums: number[] = []
    const faces = new Set<string>()
    const out: number[][] = []
    const idOf = (x: number, y: number, z: number) => {
      const key = cellOf(x, y, z)
      let id = ids.get(key)
      if (id === undefined) {
        id = ids.size
        ids.set(key, id)
        sums.push(0, 0, 0, 0)
      }
      sums[id * 4] = (sums[id * 4] ?? 0) + x
      sums[id * 4 + 1] = (sums[id * 4 + 1] ?? 0) + y
      sums[id * 4 + 2] = (sums[id * 4 + 2] ?? 0) + z
      sums[id * 4 + 3] = (sums[id * 4 + 3] ?? 0) + 1
      return id
    }
    for (let t = 0; t < n; t++) {
      const o = t * 9
      const a = idOf(tris[o] ?? 0, tris[o + 1] ?? 0, tris[o + 2] ?? 0)
      const b = idOf(tris[o + 3] ?? 0, tris[o + 4] ?? 0, tris[o + 5] ?? 0)
      const c = idOf(tris[o + 6] ?? 0, tris[o + 7] ?? 0, tris[o + 8] ?? 0)
      if (a === b || b === c || a === c) continue
      const key = [a, b, c].sort((p, q) => p - q).join(',')
      if (faces.has(key)) continue
      faces.add(key)
      out.push([a, b, c])
    }
    if (out.length <= target * 1.4 || attempt === 5) {
      const result = new Float32Array(out.length * 9)
      out.forEach((f, i) => {
        f.forEach((id, k) => {
          const cnt = sums[id * 4 + 3] ?? 1
          result[i * 9 + k * 3] = (sums[id * 4] ?? 0) / cnt
          result[i * 9 + k * 3 + 1] = (sums[id * 4 + 1] ?? 0) / cnt
          result[i * 9 + k * 3 + 2] = (sums[id * 4 + 2] ?? 0) / cnt
        })
      })
      return result
    }
    cell *= 1.35
  }
  return tris
}
