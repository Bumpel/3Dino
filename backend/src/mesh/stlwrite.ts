import type { Triangles } from './triangles.ts'

/** Binäre STL mit echten Normalen (Viewer beleuchten danach) */
export function writeStl(tris: Triangles): Buffer {
  const n = tris.length / 9
  const buf = Buffer.alloc(84 + n * 50)
  buf.write('3Dino', 0, 'latin1')
  buf.writeUInt32LE(n, 80)
  for (let t = 0; t < n; t++) {
    const o = t * 9
    const p = (k: number) => tris[o + k] ?? 0
    const ux = p(3) - p(0)
    const uy = p(4) - p(1)
    const uz = p(5) - p(2)
    const vx = p(6) - p(0)
    const vy = p(7) - p(1)
    const vz = p(8) - p(2)
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz)
    if (l > 0) {
      nx /= l
      ny /= l
      nz /= l
    }
    const b = 84 + t * 50
    buf.writeFloatLE(nx, b)
    buf.writeFloatLE(ny, b + 4)
    buf.writeFloatLE(nz, b + 8)
    for (let k = 0; k < 9; k++) buf.writeFloatLE(p(k), b + 12 + k * 4)
  }
  return buf
}

/**
 * Wendet eine 4×4-Matrix aus dem Browser an (three.js, spaltenweise). Gespiegelte Teile bekommen ihren
 * Umlaufsinn zurück, sonst wären sie im Slicer "innen nach außen".
 */
export function bake(tris: Triangles, matrix: number[]): Triangles {
  const m = (r: number, c: number) => matrix[c * 4 + r] ?? (r === c ? 1 : 0)
  const out = new Float32Array(tris.length)
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i] ?? 0
    const y = tris[i + 1] ?? 0
    const z = tris[i + 2] ?? 0
    out[i] = m(0, 0) * x + m(0, 1) * y + m(0, 2) * z + m(0, 3)
    out[i + 1] = m(1, 0) * x + m(1, 1) * y + m(1, 2) * z + m(1, 3)
    out[i + 2] = m(2, 0) * x + m(2, 1) * y + m(2, 2) * z + m(2, 3)
  }
  const det =
    m(0, 0) * (m(1, 1) * m(2, 2) - m(1, 2) * m(2, 1)) -
    m(0, 1) * (m(1, 0) * m(2, 2) - m(1, 2) * m(2, 0)) +
    m(0, 2) * (m(1, 0) * m(2, 1) - m(1, 1) * m(2, 0))
  if (det < 0) {
    for (let t = 0; t < out.length; t += 9) {
      for (let k = 0; k < 3; k++) {
        const a = out[t + 3 + k] ?? 0
        out[t + 3 + k] = out[t + 6 + k] ?? 0
        out[t + 6 + k] = a
      }
    }
  }
  return out
}

export function scaleTriangles(tris: Triangles, factor: number): Triangles {
  return tris.map((v) => v * factor)
}
