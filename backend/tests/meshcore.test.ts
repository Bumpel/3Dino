import { describe, expect, it } from 'vitest'
import yazl from 'yazl'
import { simplify } from '../src/mesh/lite.ts'
import { MeshPool } from '../src/mesh/pool.ts'
import { measure, processFile } from '../src/mesh/process.ts'
import { renderSheet, similarityVector } from '../src/mesh/render.ts'
import { ctbKey, ctbLayer } from '../src/mesh/slicer.ts'
import { findSockets } from '../src/mesh/sockets.ts'
import { bake, scaleTriangles, writeStl } from '../src/mesh/stlwrite.ts'
import { openEdges, pieces } from '../src/mesh/topology.ts'
import { read3mf, readObj, readStl, triangleCount } from '../src/mesh/triangles.ts'
import { cubeStl } from './helpers.ts'

const zip = (files: Record<string, string>): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const z = new yazl.ZipFile()
    for (const [name, text] of Object.entries(files)) z.addBuffer(Buffer.from(text), name)
    z.end()
    const parts: Buffer[] = []
    z.outputStream
      .on('data', (c: Buffer) => parts.push(c))
      .on('end', () => resolve(Buffer.concat(parts)))
      .on('error', reject)
  })

const CUBE_VERTS = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
]
const CUBE_FACES = [
  [0, 2, 1],
  [0, 3, 2],
  [4, 5, 6],
  [4, 6, 7],
  [0, 1, 5],
  [0, 5, 4],
  [1, 2, 6],
  [1, 6, 5],
  [2, 3, 7],
  [2, 7, 6],
  [3, 0, 4],
  [3, 4, 7],
]

const cube3mf = (unit = 'millimeter', transform = '') =>
  zip({
    '3D/3dmodel.model': `<?xml version="1.0"?><model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<resources><object id="1" type="model"><mesh><vertices>
${CUBE_VERTS.map(([x, y, z]) => `<vertex x="${(x ?? 0) * 10}" y="${(y ?? 0) * 10}" z="${(z ?? 0) * 10}"/>`).join('')}
</vertices><triangles>${CUBE_FACES.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('')}</triangles></mesh></object></resources>
<build><item objectid="1"${transform ? ` transform="${transform}"` : ''}/></build></model>`,
  })

describe('Dreiecke lesen', () => {
  it('STL', () => {
    const t = readStl(cubeStl(10))
    expect(triangleCount(t)).toBe(12)
    expect(measure(t)).toEqual({ triangles: 12, size: { x: 10, y: 10, z: 10 }, volumeMm3: 1000 })
  })

  it('OBJ: Y-oben wird zu Z-oben, Vielecke werden zerlegt', () => {
    const obj = `v 0 0 0\nv 4 0 0\nv 4 2 0\nv 0 2 0\nf 1 2 3 4\n`
    const t = readObj(Buffer.from(obj))
    expect(triangleCount(t)).toBe(2)
    expect(measure(t).size).toEqual({ x: 4, y: 0, z: 2 })
  })

  it('3MF mit Einheit und Transformation', async () => {
    expect(measure(read3mf(await cube3mf()))).toMatchObject({ triangles: 12, size: { x: 10, y: 10, z: 10 } })
    expect(measure(read3mf(await cube3mf('centimeter'))).size).toEqual({ x: 100, y: 100, z: 100 })
    const scaled = read3mf(await cube3mf('millimeter', '2 0 0 0 2 0 0 0 2 5 5 5'))
    expect(measure(scaled).size).toEqual({ x: 20, y: 20, z: 20 })
  })

  it('3MF ohne Mesh ist ein Fehler', async () => {
    expect(() => read3mf(Buffer.alloc(10))).toThrow()
  })
})

describe('Topologie', () => {
  it('Würfel: ein Stück, keine offenen Kanten', () => {
    const t = readStl(cubeStl(10))
    expect(pieces(t).count).toBe(1)
    expect(openEdges(t)).toBe(0)
  })

  it('zwei getrennte Würfel, einer mit Loch', () => {
    const a = readStl(cubeStl(10))
    const b = readStl(cubeStl(5)).map((v, i) => (i % 3 === 0 ? v + 50 : v))
    const both = new Float32Array([...a, ...b.subarray(0, b.length - 9)])
    expect(pieces(both).count).toBe(2)
    expect(openEdges(both)).toBe(3)
  })
})

describe('Rendern', () => {
  it('Sheet mit 6 Ansichten, nicht leer, Ähnlichkeitsvektor normiert', () => {
    const t = readStl(cubeStl(10))
    const sheet = renderSheet(t, 64)
    expect([sheet.width, sheet.height]).toEqual([192, 128])
    expect(sheet.views).toHaveLength(6)
    const lit = sheet.rgb.filter((v) => v > 120).length
    expect(lit).toBeGreaterThan(1000)
    const vec = similarityVector(sheet.views, { x: 10, y: 10, z: 10 })
    expect(Math.hypot(...vec)).toBeCloseTo(1, 2)
  })

  it('processFile liefert alles für eine STL', async () => {
    const r = await processFile(cubeStl(10), 'stl')
    expect(r.error).toBeNull()
    expect(r).toMatchObject({ triangles: 12, shells: 1, openEdges: 0, size: { x: 10, y: 10, z: 10 } })
    expect(r.thumbPng?.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    expect(r.sheetPng?.length).toBeGreaterThan(100)
    expect(r.viewStl).toBeNull()
  })

  it('processFile meldet kaputte Dateien als Fehler statt zu werfen', async () => {
    const r = await processFile(Buffer.from('kein mesh'), 'stl')
    expect(r.error).toBeTruthy()
    expect(r.sheetPng).toBeNull()
  })

  it('MeshPool verarbeitet im Worker', async () => {
    const pool = new MeshPool(1)
    try {
      const r = await pool.run(cubeStl(10), 'stl')
      expect(r.triangles).toBe(12)
    } finally {
      await pool.close()
    }
  })
})

describe('Werkzeuge', () => {
  it('simplify verringert die Dreiecke und behält die Größe', () => {
    const rows: string[] = []
    // Kugel mit vielen Dreiecken
    const N = 40
    const p = (i: number, j: number) => {
      const th = (i / N) * Math.PI
      const ph = (j / N) * 2 * Math.PI
      return `${10 * Math.sin(th) * Math.cos(ph)} ${10 * Math.sin(th) * Math.sin(ph)} ${10 * Math.cos(th)}`
    }
    for (let i = 0; i <= N; i++) for (let j = 0; j < N; j++) rows.push(`v ${p(i, j)}`)
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++) {
        const a = i * N + j + 1
        const b = i * N + ((j + 1) % N) + 1
        rows.push(`f ${a} ${b} ${b + N}`, `f ${a} ${b + N} ${a + N}`)
      }
    const t = readObj(Buffer.from(rows.join('\n')))
    const lite = simplify(t, 500)
    expect(triangleCount(lite)).toBeLessThan(triangleCount(t))
    expect(triangleCount(lite)).toBeGreaterThan(50)
    expect(measure(lite).size.x).toBeGreaterThan(18)
  })

  it('findSockets findet die ebenen Flächen eines Würfels', () => {
    const s = findSockets(readStl(cubeStl(10)))
    expect(s.length).toBeGreaterThanOrEqual(1)
    for (const x of s) expect(Math.hypot(...x.n)).toBeCloseTo(1, 3)
  })

  it('bake: Spiegeln dreht den Umlaufsinn um, Volumen bleibt positiv', () => {
    const t = readStl(cubeStl(10))
    const mirrored = bake(t, [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
    expect(measure(mirrored).volumeMm3).toBeCloseTo(1000)
    expect(measure(scaleTriangles(t, 2)).volumeMm3).toBeCloseTo(8000)
    const back = readStl(writeStl(mirrored))
    expect(measure(back).size).toEqual({ x: 10, y: 10, z: 10 })
  })

  it('CTB-Schicht: Lauflängen werden zu Pixeln', () => {
    // 3 Pixel belichtet, 5 frei, 1 belichtet = 3x3
    const img = ctbLayer(Uint8Array.from([0x80 | 0x7f, 3, 0x80, 5, 0x7f]), 3, 3)
    expect(img && [...img]).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 1])
    expect(ctbLayer(Uint8Array.from([0x7f]), 3, 3)).toBeNull()
    expect(ctbKey(1, 0, 6)).toHaveLength(6)
    expect([...ctbKey(0, 0, 4)]).toEqual([...ctbKey(0, 0, 4)])
  })
})
