import type { Readable } from 'node:stream'
import { MeshAccumulator, type MeshAnalysis, MeshError } from './bounds.ts'

/**
 * Wertet eine OBJ-Datei aus: Ausmaße aus den Ecken (v), Dreiecke aus den Flächen (f; ein n-Eck zählt als n-2).
 * OBJ ist meist "Y oben", deshalb werden Y und Z für die Anzeige getauscht (Höhe = z wie bei STL).
 * Ein Volumen wird nicht berechnet (dafür müsste man die Flächen auflösen).
 */
export async function analyzeObj(stream: Readable): Promise<MeshAnalysis> {
  const acc = new MeshAccumulator()
  let triangles = 0
  let carry = ''
  const lines = (text: string) => {
    for (const line of text.split('\n')) {
      if (line.startsWith('v ')) {
        const [, x, y, z] = line.trim().split(/\s+/)
        acc.point(Number(x), Number(z), Number(y))
      } else if (line.startsWith('f ')) {
        triangles += Math.max(1, line.trim().split(/\s+/).length - 3)
      }
    }
  }
  for await (const chunk of stream) {
    const text = carry + (chunk as Buffer).toString('latin1')
    const cut = text.lastIndexOf('\n')
    lines(cut >= 0 ? text.slice(0, cut) : '')
    carry = cut >= 0 ? text.slice(cut + 1) : text
  }
  lines(carry)
  if (!acc.hasPoints) throw new MeshError('OBJ enthält keine Punkte.')
  return { triangles, size: acc.size(), volumeMm3: null }
}
