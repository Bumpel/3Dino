/**
 * Dreiecke aus 3D-Dateien lesen. Ergebnis ist immer ein Float32Array mit 9 Zahlen je Dreieck
 * (x0,y0,z0, x1,y1,z1, x2,y2,z2), in Millimetern und "Z oben" wie STL und Slicer.
 *
 * Gebraucht für: Vorschaubilder, Stücke/offene Kanten, Andock-Flächen, vereinfachte Meshes und das
 * Zusammenbacken von Kitbashes. Der Browser-Viewer liest die Dateien selbst.
 */
import { inflateRawSync } from 'node:zlib'
import { MeshError } from './bounds.ts'
import { detectStlKind } from './stl.ts'

export type Triangles = Float32Array

/** Mehr Dreiecke werden nicht verarbeitet (Arbeitsspeicher); solche Dateien bekommen kein Vorschaubild. */
export const MAX_TRIANGLES = 8_000_000

export function triangleCount(t: Triangles): number {
  return t.length / 9
}

function guard(count: number): void {
  if (count > MAX_TRIANGLES) {
    throw new MeshError(
      `Zu viele Dreiecke (${count.toLocaleString('de-DE')}), höchstens ${MAX_TRIANGLES.toLocaleString('de-DE')}`,
    )
  }
}

export function readStl(buf: Buffer): Triangles {
  const kind = detectStlKind(buf.subarray(0, 512), buf.length)
  if (kind === 'binary') {
    const n = (buf.length - 84) / 50
    guard(n)
    const out = new Float32Array(n * 9)
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50 + 12
      for (let k = 0; k < 9; k++) out[i * 9 + k] = buf.readFloatLE(o + k * 4)
    }
    return out
  }
  if (kind === 'text') {
    const values: number[] = []
    for (const m of buf.toString('latin1').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
      values.push(Number(m[1]), Number(m[2]), Number(m[3]))
    }
    const usable = values.length - (values.length % 9)
    guard(usable / 9)
    return Float32Array.from(values.slice(0, usable))
  }
  throw new MeshError('Keine gültige STL (Größe passt nicht zur Dreieckszahl).')
}

/** OBJ: Flächen werden als Fächer in Dreiecke zerlegt; "Y oben" wird zu "Z oben" (wie im Viewer). */
export function readObj(buf: Buffer): Triangles {
  const v: number[] = []
  const tris: number[] = []
  for (const line of buf.toString('latin1').split('\n')) {
    if (line.startsWith('v ')) {
      const [, x, y, z] = line.trim().split(/\s+/)
      // wie die Desktop-App: (x, y, z) -> (x, -z, y)
      v.push(Number(x), -Number(z), Number(y))
    } else if (line.startsWith('f ')) {
      const count = v.length / 3
      const ids = line
        .trim()
        .split(/\s+/)
        .slice(1)
        .map((p) => {
          const n = Number.parseInt(p.split('/')[0] ?? '', 10)
          return n < 0 ? count + n : n - 1
        })
      for (let i = 1; i + 1 < ids.length; i++) tris.push(ids[0] ?? 0, ids[i] ?? 0, ids[i + 1] ?? 0)
    }
  }
  guard(tris.length / 3)
  const out = new Float32Array(tris.length * 3)
  tris.forEach((idx, i) => {
    out[i * 3] = v[idx * 3] ?? Number.NaN
    out[i * 3 + 1] = v[idx * 3 + 1] ?? Number.NaN
    out[i * 3 + 2] = v[idx * 3 + 2] ?? Number.NaN
  })
  return out
}

// ── 3MF: ZIP mit XML, Objekte mit Komponenten und Transformationen ─────────────────────────────

interface ZipEntryInfo {
  name: string
  method: number
  compressedSize: number
  localOffset: number
}

/** Minimaler ZIP-Leser für Puffer im Speicher (für 3MF, die selten über ein paar hundert MB kommen) */
export function readZipEntries(buf: Buffer): ZipEntryInfo[] {
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new MeshError('Keine gültige ZIP-Datei (3MF).')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out: ZipEntryInfo[] = []
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break
    const method = buf.readUInt16LE(p + 10)
    const compressedSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    out.push({ name: buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'), method, compressedSize, localOffset })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

export function zipEntryData(buf: Buffer, e: ZipEntryInfo): Buffer {
  const p = e.localOffset
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28)
  const data = buf.subarray(start, start + e.compressedSize)
  if (e.method === 0) return data
  if (e.method === 8) return inflateRawSync(data)
  throw new MeshError(`ZIP-Kompression ${e.method} wird nicht unterstützt`)
}

const UNITS: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
}
type Mat = number[] // 12 Zahlen: 3x3 Rotation (zeilenweise) + Verschiebung, wie im 3MF-Format

const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]
const parseMat = (s: string | undefined): Mat => (s ? s.trim().split(/\s+/).map(Number) : IDENTITY)
/** a gefolgt von b (Zeilenvektoren: p' = p·R + t) */
function combine(a: Mat, b: Mat): Mat {
  const r = (m: Mat, i: number, j: number) => m[i * 3 + j] ?? 0
  const out: number[] = []
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) out.push(r(a, i, 0) * r(b, 0, j) + r(a, i, 1) * r(b, 1, j) + r(a, i, 2) * r(b, 2, j))
  for (let j = 0; j < 3; j++)
    out.push((a[9] ?? 0) * r(b, 0, j) + (a[10] ?? 0) * r(b, 1, j) + (a[11] ?? 0) * r(b, 2, j) + (b[9 + j] ?? 0))
  return out
}

const attr = (tag: string, name: string) => new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1]

interface Obj3mf {
  v: Float32Array
  t: Uint32Array
  comps: { path: string; id: string; m: Mat }[]
}

/** 3MF in Dreiecke: Build-Items, Komponenten und die Mehrdatei-Erweiterung (Port von mmcore.convert_3mf). */
export function read3mf(buf: Buffer): Triangles {
  const entries = readZipEntries(buf)
  const objs = new Map<string, Obj3mf>()
  const build: { path: string; id: string; m: Mat }[] = []
  let unit = 1
  for (const e of entries.filter((x) => x.name.toLowerCase().endsWith('.model'))) {
    const xml = zipEntryData(buf, e).toString('utf8')
    const file = e.name.replace(/^\//, '')
    const u = /<model\b[^>]*\bunit="([a-z]+)"/i.exec(xml)?.[1]
    if (u && UNITS[u]) unit = UNITS[u] as number
    for (const om of xml.matchAll(/<object\b([^>]*)>([\s\S]*?)<\/object>/g)) {
      const id = attr(om[1] ?? '', 'id') ?? ''
      const body = om[2] ?? ''
      const vs: number[] = []
      for (const m of body.matchAll(/<vertex\b([^>]*)\/?>/g)) {
        vs.push(Number(attr(m[1] ?? '', 'x')), Number(attr(m[1] ?? '', 'y')), Number(attr(m[1] ?? '', 'z')))
      }
      const ts: number[] = []
      for (const m of body.matchAll(/<triangle\b([^>]*)\/?>/g)) {
        ts.push(Number(attr(m[1] ?? '', 'v1')), Number(attr(m[1] ?? '', 'v2')), Number(attr(m[1] ?? '', 'v3')))
      }
      const comps = [...body.matchAll(/<component\b([^>]*)\/?>/g)].map((m) => ({
        path: (attr(m[1] ?? '', 'path') ?? `/${file}`).replace(/^\//, ''),
        id: attr(m[1] ?? '', 'objectid') ?? '',
        m: parseMat(attr(m[1] ?? '', 'transform')),
      }))
      objs.set(`${file}#${id}`, { v: Float32Array.from(vs), t: Uint32Array.from(ts), comps })
    }
    for (const m of xml.matchAll(/<item\b([^>]*)\/?>/g)) {
      build.push({
        path: (attr(m[1] ?? '', 'path') ?? `/${file}`).replace(/^\//, ''),
        id: attr(m[1] ?? '', 'objectid') ?? '',
        m: parseMat(attr(m[1] ?? '', 'transform')),
      })
    }
  }
  const out: number[] = []
  const add = (key: string, m: Mat, depth: number) => {
    const o = objs.get(key)
    if (!o || depth > 12) return
    for (let i = 0; i < o.t.length; i++) {
      const vi = (o.t[i] ?? 0) * 3
      const x = o.v[vi] ?? 0
      const y = o.v[vi + 1] ?? 0
      const z = o.v[vi + 2] ?? 0
      for (let j = 0; j < 3; j++) {
        out.push((x * (m[j] ?? 0) + y * (m[3 + j] ?? 0) + z * (m[6 + j] ?? 0) + (m[9 + j] ?? 0)) * unit)
      }
    }
    guard(out.length / 9)
    for (const c of o.comps) add(`${c.path}#${c.id}`, combine(c.m, m), depth + 1)
  }
  for (const b of build) add(`${b.path}#${b.id}`, b.m, 0)
  if (!out.length) throw new MeshError('3MF enthält kein Mesh.')
  return Float32Array.from(out)
}

export async function readTriangles(buf: Buffer, format: string): Promise<Triangles> {
  switch (format) {
    case 'stl':
      return readStl(buf)
    case 'obj':
      return readObj(buf)
    case '3mf':
      return read3mf(buf)
    case 'lys':
    case 'chitubox':
    case 'ctb': {
      const { readSlicer } = await import('./slicer.ts')
      return readSlicer(buf, format)
    }
    default:
      throw new MeshError(`Format .${format} hat kein lesbares Mesh.`)
  }
}
