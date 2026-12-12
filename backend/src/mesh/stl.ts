import type { Readable } from 'node:stream'
import { MeshAccumulator, type MeshAnalysis, MeshError } from './bounds.ts'

const HEADER = 84
const RECORD = 50

/**
 * Wertet eine STL-Datei aus (binär oder Text), ohne sie komplett in den Speicher zu laden.
 * `size` ist die Dateigröße in Bytes; sie entscheidet mit, ob eine Datei binär ist.
 */
export async function analyzeStl(stream: Readable, size: number): Promise<MeshAnalysis> {
  if (size < 15) throw new MeshError('Datei ist zu klein für eine STL.')
  let head = Buffer.alloc(0)
  const iterator = stream[Symbol.asyncIterator]()
  while (head.length < Math.min(size, 512)) {
    const next = await iterator.next()
    if (next.done) break
    head = Buffer.concat([head, next.value as Buffer])
  }
  const kind = detectStlKind(head, size)
  if (kind === 'text') return analyzeTextStl(head, iterator)
  if (kind === 'binary') return analyzeBinaryStl(head, iterator, (size - HEADER) / RECORD)
  stream.destroy()
  throw new MeshError('Keine gültige STL: Die Dateigröße passt nicht zur Anzahl der Dreiecke (Datei beschädigt?).')
}

/**
 * Manche Programme schreiben "solid" auch an den Anfang von Binärdateien, und manche schreiben eine falsche
 * Dreieckszahl in den Kopf. Deshalb entscheidet die Dateigröße: 84 + 50 × n Bytes = binär.
 */
export function detectStlKind(head: Buffer, size: number): 'binary' | 'text' | 'invalid' {
  const fitsBinary = size >= HEADER && (size - HEADER) % RECORD === 0
  const start = head.subarray(0, 512).toString('latin1').trimStart().toLowerCase()
  const looksText = start.startsWith('solid') && /facet|endsolid/.test(start)
  if (looksText && !(fitsBinary && head.length >= HEADER && HEADER + head.readUInt32LE(80) * RECORD === size))
    return 'text'
  if (fitsBinary) return 'binary'
  return 'invalid'
}

async function analyzeBinaryStl(first: Buffer, rest: AsyncIterator<Buffer>, triangles: number): Promise<MeshAnalysis> {
  const acc = new MeshAccumulator()
  let buf = first.subarray(HEADER)
  for (;;) {
    const usable = buf.length - (buf.length % RECORD)
    for (let o = 0; o < usable; o += RECORD) {
      // 12 Bytes Normale überspringen, dann drei Ecken mit je drei 32-Bit-Floats (little endian)
      acc.add(
        buf.readFloatLE(o + 12),
        buf.readFloatLE(o + 16),
        buf.readFloatLE(o + 20),
        buf.readFloatLE(o + 24),
        buf.readFloatLE(o + 28),
        buf.readFloatLE(o + 32),
        buf.readFloatLE(o + 36),
        buf.readFloatLE(o + 40),
        buf.readFloatLE(o + 44),
      )
    }
    buf = buf.subarray(usable)
    const next = await rest.next()
    if (next.done) break
    buf = buf.length ? Buffer.concat([buf, next.value]) : next.value
  }
  if (acc.triangles !== triangles || !acc.hasPoints) throw new MeshError('STL enthält keine gültigen Dreiecke.')
  return { triangles: acc.triangles, size: acc.size(), volumeMm3: acc.volume() }
}

const VERTEX = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi

async function analyzeTextStl(first: Buffer, rest: AsyncIterator<Buffer>): Promise<MeshAnalysis> {
  const acc = new MeshAccumulator()
  const pending: number[] = []
  let carry = ''
  const consume = (text: string) => {
    for (const m of text.matchAll(VERTEX)) {
      pending.push(Number(m[1]), Number(m[2]), Number(m[3]))
      if (pending.length === 9) {
        const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = pending
        acc.add(a, b, c, d, e, f, g, h, i)
        pending.length = 0
      }
    }
  }
  let chunk: Buffer | undefined = first
  while (chunk) {
    const text = carry + chunk.toString('latin1')
    const cut = text.lastIndexOf('\n') // nur bis zur letzten vollständigen Zeile auswerten
    consume(cut >= 0 ? text.slice(0, cut) : '')
    carry = cut >= 0 ? text.slice(cut) : text
    const next = await rest.next()
    chunk = next.done ? undefined : next.value
  }
  consume(carry)
  if (!acc.triangles || !acc.hasPoints) throw new MeshError('Text-STL enthält keine Dreiecke.')
  return { triangles: acc.triangles, size: acc.size(), volumeMm3: acc.volume() }
}
