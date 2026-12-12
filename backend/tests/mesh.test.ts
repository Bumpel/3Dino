import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { MeshError } from '../src/mesh/bounds.ts'
import { analyzeObj } from '../src/mesh/obj.ts'
import { analyzeStl, detectStlKind } from '../src/mesh/stl.ts'
import { cubeStl, cubeTextStl } from './helpers.ts'

/** Stream in kleinen Stücken, damit auch die Übergänge zwischen Blöcken getestet werden */
const chunked = (buf: Buffer, size = 7) =>
  Readable.from(Array.from({ length: Math.ceil(buf.length / size) }, (_, i) => buf.subarray(i * size, (i + 1) * size)))

describe('STL', () => {
  it('binärer Würfel: 12 Dreiecke, 10×10×10 mm, 1000 mm³', async () => {
    const stl = cubeStl(10)
    expect(await analyzeStl(chunked(stl), stl.length)).toEqual({
      triangles: 12,
      size: { x: 10, y: 10, z: 10 },
      volumeMm3: 1000,
    })
  })

  it('Text-STL mit demselben Ergebnis', async () => {
    const stl = cubeTextStl(20)
    expect(await analyzeStl(chunked(stl, 13), stl.length)).toEqual({
      triangles: 12,
      size: { x: 20, y: 20, z: 20 },
      volumeMm3: 8000,
    })
  })

  it('falsche Dreieckszahl im Kopf wird an der Dateigröße erkannt', async () => {
    const stl = cubeStl(10, 999)
    expect((await analyzeStl(Readable.from([stl]), stl.length)).triangles).toBe(12)
  })

  it('Binärdatei, die mit "solid" beginnt, bleibt binär', () => {
    const stl = cubeStl(10)
    stl.write('solid facet endsolid', 0, 'latin1')
    expect(detectStlKind(stl, stl.length)).toBe('binary')
  })

  it('kaputte Dateien geben einen Fehler statt abzustürzen', async () => {
    const broken = Buffer.alloc(200, 1)
    await expect(analyzeStl(Readable.from([broken]), broken.length)).rejects.toBeInstanceOf(MeshError)
  })
})

describe('OBJ', () => {
  it('Ausmaße und Dreiecke, Y wird zur Höhe', async () => {
    const obj = 'v 0 0 0\nv 10 30 0\nv 0 30 5\nv 10 0 5\nf 1 2 3\nf 1 2 3 4\n'
    expect(await analyzeObj(chunked(Buffer.from(obj), 5))).toEqual({
      triangles: 3,
      size: { x: 10, y: 5, z: 30 },
      volumeMm3: null,
    })
  })
})
