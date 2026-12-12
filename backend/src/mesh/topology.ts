/**
 * Topologie eines Dreiecksnetzes: gleiche Ecken zusammenfassen, getrennte Stücke zählen, offene Kanten finden.
 * Stücke = wie viele Einzelteile in einer Datei stecken (z. B. Arm + Waffe), offene Kanten = 0 heißt wasserdicht.
 */
import type { Triangles } from './triangles.ts'

/** Jede Ecke bekommt eine Nummer; Ecken mit exakt gleichen Koordinaten dieselbe. */
export function weldVertices(tris: Triangles): { ids: Uint32Array; count: number } {
  const n = tris.length / 3
  const bits = new Uint32Array(tris.buffer, tris.byteOffset, tris.length)
  let cap = 1
  while (cap < n * 2) cap <<= 1
  const table = new Int32Array(cap).fill(-1) // Index der ersten Ecke mit diesem Wert
  const ids = new Uint32Array(n)
  const firstOf = new Uint32Array(n)
  let count = 0
  for (let i = 0; i < n; i++) {
    const a = bits[i * 3] ?? 0
    const b = bits[i * 3 + 1] ?? 0
    const c = bits[i * 3 + 2] ?? 0
    let h = (Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(c, 0xc2b2ae3d)) >>> 0
    for (;;) {
      const slot = h & (cap - 1)
      const e = table[slot] ?? -1
      if (e < 0) {
        table[slot] = i
        firstOf[count] = i
        ids[i] = count++
        break
      }
      if (bits[e * 3] === a && bits[e * 3 + 1] === b && bits[e * 3 + 2] === c) {
        ids[i] = ids[e] ?? 0
        break
      }
      h = (h + 1) >>> 0
    }
  }
  return { ids, count }
}

/** Stück-Nummer je Dreieck (0 = größtes Stück) und Anzahl der Stücke */
export function pieces(tris: Triangles): { labels: Uint16Array; count: number } {
  const { ids, count } = weldVertices(tris)
  const parent = new Int32Array(count)
  for (let i = 0; i < count; i++) parent[i] = i
  const find = (x: number): number => {
    let r = x
    while ((parent[r] ?? r) !== r) r = parent[r] ?? r
    let y = x
    while ((parent[y] ?? y) !== r) {
      const next = parent[y] ?? y
      parent[y] = r
      y = next
    }
    return r
  }
  const n = ids.length / 3
  for (let t = 0; t < n; t++) {
    const a = find(ids[t * 3] ?? 0)
    const b = find(ids[t * 3 + 1] ?? 0)
    const c = find(ids[t * 3 + 2] ?? 0)
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b)
    const ab = find(a)
    if (ab !== c) parent[Math.max(ab, c)] = Math.min(ab, c)
  }
  const sizes = new Map<number, number>()
  const roots = new Int32Array(n)
  for (let t = 0; t < n; t++) {
    const r = find(ids[t * 3] ?? 0)
    roots[t] = r
    sizes.set(r, (sizes.get(r) ?? 0) + 1)
  }
  const rank = new Map([...sizes.entries()].sort((a, b) => b[1] - a[1]).map(([r], i) => [r, i]))
  const labels = new Uint16Array(n)
  for (let t = 0; t < n; t++) labels[t] = Math.min(rank.get(roots[t] ?? 0) ?? 0, 65535)
  return { labels, count: sizes.size }
}

/** Kanten, die nur zu einem Dreieck gehören (Löcher im Netz) */
export function openEdges(tris: Triangles): number {
  const { ids, count } = weldVertices(tris)
  const n = ids.length / 3
  const keys = new Float64Array(n * 3)
  for (let t = 0; t < n; t++) {
    for (let e = 0; e < 3; e++) {
      const a = ids[t * 3 + e] ?? 0
      const b = ids[t * 3 + ((e + 1) % 3)] ?? 0
      keys[t * 3 + e] = a < b ? a * count + b : b * count + a
    }
  }
  keys.sort()
  let open = 0
  for (let i = 0; i < keys.length; ) {
    let j = i + 1
    while (j < keys.length && keys[j] === keys[i]) j++
    if (j - i === 1) open++
    i = j
  }
  return open
}
