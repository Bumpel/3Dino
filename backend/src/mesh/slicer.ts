/**
 * Meshes und Vorschaubilder aus Slicer-Dateien (Port von slicerfmt.py und slicer_previews.py der Desktop-App).
 *   .lys      (Lychee): JSON-Tabelle der gespeicherten Dateien, Meshes als <hash>.bin
 *   .chitubox: Tabelle von Einträgen mit einer einfachen Dreiecksliste je Modell
 *   .ctb      : nur geschnittene Schichten; daraus wird ein Voxel-Modell gebaut (grob, aber maßstabsgetreu)
 * Die Platzierung und die Stützen stecken in verschlüsselten Teilen und werden nicht gelesen.
 */
import { MeshError } from './bounds.ts'
import { MAX_TRIANGLES, type Triangles } from './triangles.ts'

interface Mesh {
  v: Float32Array
  t: Uint32Array
}

function lysTable(buf: Buffer): {
  table: Record<string, { offset: number | string; size: number | string }>
  start: number
} {
  const total = buf.readUInt32LE(4)
  const n = buf.readUInt32LE(12)
  const table = (
    JSON.parse(buf.subarray(16, 16 + n).toString('utf8')) as {
      mangoFiles: Record<string, { offset: number; size: number }>
    }
  ).mangoFiles
  return { table, start: 8 + total }
}

function* lysMeshes(buf: Buffer): Generator<Mesh> {
  const { table, start } = lysTable(buf)
  for (const [name, e] of Object.entries(table)) {
    if (!name.endsWith('.bin') || name === 'scene.bin' || name.endsWith('_islands.bin')) continue
    const off = start + Number(e.offset)
    const size = Number(e.size)
    const ntri = buf.readUInt32LE(off)
    if (4 + 48 * ntri === size) {
      // ältere Variante: je Dreieck drei Ecken und die Normale, Umlaufsinn umgekehrt
      const v = new Float32Array(ntri * 9)
      for (let i = 0; i < ntri; i++) {
        for (let c = 0; c < 3; c++) {
          for (let k = 0; k < 3; k++) v[i * 9 + c * 3 + k] = buf.readFloatLE(off + 4 + i * 48 + (2 - c) * 12 + k * 4)
        }
      }
      yield { v, t: Uint32Array.from({ length: ntri * 3 }, (_, i) => i) }
      continue
    }
    const nidx = buf.readUInt32LE(off + 8)
    const nflt = buf.readUInt32LE(off + 12)
    if (20 + 4 * nidx + 4 * nflt !== size || nidx % 3 || nflt % 3) throw new MeshError(`${name}: unbekannter Aufbau`)
    const t = new Uint32Array(nidx)
    for (let i = 0; i < nidx; i++) t[i] = buf.readUInt32LE(off + 20 + i * 4)
    const v = new Float32Array(nflt)
    for (let i = 0; i < nflt; i++) v[i] = buf.readFloatLE(off + 20 + nidx * 4 + i * 4)
    yield { v, t }
  }
}

function* chituboxMeshes(buf: Buffer): Generator<Mesh> {
  if (buf.readUInt32BE(0) !== 0x431223ab) throw new MeshError('Keine CHITUBOX-Projektdatei')
  let cur = buf.readUInt32LE(8)
  let seen = 0
  while (cur + 280 <= buf.length) {
    const o1 = buf.readUInt32LE(cur + 268)
    const o2 = buf.readUInt32LE(cur + 272)
    const s2 = buf.readUInt32LE(cur + 276)
    if (!(cur < o1 && cur < o2 && s2 && s2 % 36 === 0 && o2 + s2 <= buf.length)) break
    const v = new Float32Array(s2 / 4)
    for (let i = 0; i < v.length; i++) v[i] = buf.readFloatLE(o2 + i * 4)
    seen++
    yield { v, t: Uint32Array.from({ length: v.length / 3 }, (_, i) => i) }
    cur = cur + 680 < Math.min(o1, o2) ? cur + 680 : Math.max(o1, o2 + s2)
    if (cur === o1) break
  }
  if (!seen) throw new MeshError('Keine Modelltabelle gefunden')
}

/** Schlüsselstrom einer CTB-Schicht (32-Bit-Arithmetik wie im Original) */
export function ctbKey(seed: number, layer: number, n: number): Uint8Array {
  const init = (Math.imul(seed, 0x2d83cdac) + 0xd8a83423) >>> 0
  const key = Math.imul((Math.imul(layer, 0x1e1530cd) + 0xec3d47cd) >>> 0, init) >>> 0
  const words = Math.ceil(n / 4)
  const out = new Uint8Array(words * 4)
  const view = new DataView(out.buffer)
  for (let i = 0; i < words; i++) view.setUint32(i * 4, (key + Math.imul(init, i)) >>> 0, true)
  return out.subarray(0, n)
}

/** Eine RLE-Schicht zu einem Bild (true = belichtet). null, wenn die Pixelzahl nicht aufgeht. */
export function ctbLayer(data: Uint8Array, w: number, h: number): Uint8Array | null {
  const out = new Uint8Array(w * h)
  let n = 0
  let pos = 0
  while (n < data.length) {
    let code = data[n++] ?? 0
    let run = 1
    if (code & 0x80) {
      code &= 0x7f
      const s = data[n++] ?? 0
      if (!(s & 0x80)) run = s
      else if ((s & 0xc0) === 0x80) run = ((s & 0x3f) << 8) | (data[n++] ?? 0)
      else if ((s & 0xe0) === 0xc0) {
        run = ((s & 0x1f) << 16) | ((data[n] ?? 0) << 8) | (data[n + 1] ?? 0)
        n += 2
      } else if ((s & 0xf0) === 0xe0) {
        run = ((s & 0x0f) << 24) | ((data[n] ?? 0) << 16) | ((data[n + 1] ?? 0) << 8) | (data[n + 2] ?? 0)
        n += 3
      }
    }
    if (code >= 64) out.fill(1, pos, Math.min(pos + run, out.length))
    pos += run
  }
  return pos === w * h ? out : null
}

/** Voxel-Gitter aus einer .ctb: z, y, x mit Schrittweite step Pixel/Schichten */
function ctbVolume(buf: Buffer, step = 4) {
  if (buf.readUInt32BE(0) !== 0x8600fd12) throw new MeshError('Verschlüsseltes CTB-Format wird nicht unterstützt')
  const u = (i: number) => buf.readUInt32LE(i * 4)
  const f = (i: number) => buf.readFloatLE(i * 4)
  const bedx = f(2)
  const bedy = f(3)
  const lh = f(8)
  const w = u(13)
  const h = u(14)
  const table = u(16)
  const layers = u(17)
  const seed = u(25)
  const hh = Math.floor(h / step)
  const ww = Math.floor(w / step)
  const dz = Math.ceil(layers / step)
  const vol = new Uint8Array(dz * hh * ww)
  for (let n = 0; n < layers; n++) {
    const off = buf.readUInt32LE(table + n * 36 + 12)
    const len = buf.readUInt32LE(table + n * 36 + 16)
    let raw = new Uint8Array(buf.subarray(off, off + len))
    if (seed) {
      const key = ctbKey(seed, n, raw.length)
      raw = raw.map((b, i) => b ^ (key[i] ?? 0))
    }
    const img = ctbLayer(raw, w, h)
    if (!img) throw new MeshError(`Schicht ${n} lässt sich nicht lesen`)
    const z = Math.floor(n / step)
    for (let y = 0; y < hh * step; y++) {
      for (let x = 0; x < ww * step; x++) {
        if (img[y * w + x]) vol[(z * hh + Math.floor(y / step)) * ww + Math.floor(x / step)] = 1
      }
    }
  }
  return { vol, dims: [dz, hh, ww] as const, size: [(bedx / w) * step, (bedy / h) * step, lh * step] as const }
}

/** Außenflächen eines Voxel-Gitters als Dreiecke (in mm) */
function voxelsToTriangles(
  vol: Uint8Array,
  dims: readonly [number, number, number],
  size: readonly [number, number, number],
): Triangles {
  const [D, H, W] = dims
  const at = (z: number, y: number, x: number) =>
    z < 0 || y < 0 || x < 0 || z >= D || y >= H || x >= W ? 0 : (vol[(z * H + y) * W + x] ?? 0)
  const out: number[] = []
  // Index-Reihenfolge z,y,x -> Koordinaten x,y,z
  const push = (p: number[][]) => {
    for (const q of [p[0], p[1], p[2], p[0], p[2], p[3]])
      out.push((q?.[2] ?? 0) * size[0], (q?.[1] ?? 0) * size[1], (q?.[0] ?? 0) * size[2])
  }
  for (let z = -1; z < D; z++) {
    for (let y = -1; y < H; y++) {
      for (let x = -1; x < W; x++) {
        const a = at(z, y, x)
        for (const [axis, b] of [
          [0, at(z + 1, y, x)],
          [1, at(z, y + 1, x)],
          [2, at(z, y, x + 1)],
        ] as const) {
          if (a === b) continue
          const p = [z, y, x]
          p[axis] = (p[axis] ?? 0) + 1
          const ia = (axis + 1) % 3
          const ib = (axis + 2) % 3
          const q = (da: number, db: number) => {
            const c = [...p]
            c[ia] = (c[ia] ?? 0) + da
            c[ib] = (c[ib] ?? 0) + db
            return c
          }
          const quad = [p, q(1, 0), q(1, 1), q(0, 1)]
          push(b > a ? quad : quad.reverse())
          if (out.length / 9 > MAX_TRIANGLES) throw new MeshError('Voxel-Modell zu groß')
        }
      }
    }
  }
  return Float32Array.from(out)
}

/** Mehrere Meshes nebeneinander legen, damit Teile am Ursprung nicht übereinanderliegen */
function sideBySide(meshes: Iterable<Mesh>): Triangles {
  const out: number[] = []
  let x = 0
  let gap: number | null = null
  for (const { v, t } of meshes) {
    let lo = [Infinity, Infinity, Infinity]
    let hi = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < v.length; i += 3) {
      lo = lo.map((l, k) => Math.min(l, v[i + k] ?? 0))
      hi = hi.map((h, k) => Math.max(h, v[i + k] ?? 0))
    }
    gap ??= Math.max(Math.max(...hi.map((h, k) => h - (lo[k] ?? 0))) * 0.1, 1)
    const shift = x - (lo[0] ?? 0)
    for (let i = 0; i < t.length; i++) {
      const vi = (t[i] ?? 0) * 3
      out.push((v[vi] ?? 0) + shift, v[vi + 1] ?? 0, v[vi + 2] ?? 0)
    }
    if (out.length / 9 > MAX_TRIANGLES) throw new MeshError('Zu viele Dreiecke')
    x += (hi[0] ?? 0) - (lo[0] ?? 0) + gap
  }
  if (!out.length) throw new MeshError('Kein Mesh in der Datei')
  return Float32Array.from(out)
}

export function readSlicer(buf: Buffer, format: string): Triangles {
  if (format === 'lys') return sideBySide(lysMeshes(buf))
  if (format === 'chitubox') return sideBySide(chituboxMeshes(buf))
  if (format === 'ctb') {
    const { vol, dims, size } = ctbVolume(buf)
    return voxelsToTriangles(vol, dims, size)
  }
  throw new MeshError(`Kein Mesh-Leser für .${format}`)
}

/** Vorschaubild, das im Slicer-Format selbst steckt: PNG-Bytes (.lys) bzw. RGB-Pixel (.ctb) */
export function slicerPreview(
  buf: Buffer,
  format: string,
): { png: Buffer } | { rgb: Uint8Array; w: number; h: number } | null {
  try {
    if (format === 'lys') {
      const n = buf.readUInt32LE(12)
      const table = (
        JSON.parse(buf.subarray(16, 16 + n).toString('utf8')) as {
          mangoFiles: Record<string, { offset: number; size: number }>
        }
      ).mangoFiles
      const e = table['preview.png']
      if (!e) return null
      const b = buf.subarray(16 + n + Number(e.offset), 16 + n + Number(e.offset) + Number(e.size))
      const p = b.indexOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))
      return p >= 0 ? { png: Buffer.from(b.subarray(p)) } : null
    }
    if (format === 'ctb') {
      if (buf.readUInt32BE(0) !== 0x8600fd12) return null
      const off = buf.readUInt32LE(60) || buf.readUInt32LE(72)
      const w = buf.readUInt32LE(off)
      const h = buf.readUInt32LE(off + 4)
      const data = buf.readUInt32LE(off + 8)
      const size = buf.readUInt32LE(off + 12)
      if (!(w > 0 && w <= 2048 && h > 0 && h <= 2048)) return null
      const rgb = new Uint8Array(w * h * 3)
      let i = data
      let o = 0
      while (i < data + size && o < w * h) {
        const c = (buf[i] ?? 0) | ((buf[i + 1] ?? 0) << 8)
        i += 2
        let rep = 1
        if (c & 0x20) {
          rep += (buf[i] ?? 0) | (((buf[i + 1] ?? 0) & 0x0f) << 8)
          i += 2
        }
        for (let r = 0; r < rep && o < w * h; r++, o++) {
          rgb[o * 3] = (c & 0x1f) << 3
          rgb[o * 3 + 1] = ((c >> 6) & 0x1f) << 3
          rgb[o * 3 + 2] = ((c >> 11) & 0x1f) << 3
        }
      }
      return { rgb, w, h }
    }
  } catch {
    return null
  }
  return null
}
