/**
 * Verarbeitet eine Datei vollständig: Dreiecke lesen, Maße/Volumen/Stücke/offene Kanten, Vorschaubild,
 * 6-Ansichten-Sheet, Ähnlichkeitsvektor, bei Slicer-Dateien eine STL für den Viewer.
 * Läuft in einem Worker-Thread (worker.ts), damit der Server währenddessen antwortet.
 */
import { MeshAccumulator, MeshError } from './bounds.ts'
import { encodePng } from './png.ts'
import { renderSheet, renderView, similarityVector, VIEWS } from './render.ts'
import { slicerPreview } from './slicer.ts'
import { writeStl } from './stlwrite.ts'
import { openEdges, pieces } from './topology.ts'
import { readTriangles, type Triangles } from './triangles.ts'

export interface ProcessResult {
  triangles: number | null
  size: { x: number; y: number; z: number } | null
  volumeMm3: number | null
  shells: number | null
  openEdges: number | null
  thumbPng: Buffer | null
  sheetPng: Buffer | null
  /** nur für Formate, die der Browser nicht selbst lesen kann (Slicer-Dateien) */
  viewStl: Buffer | null
  vector: number[] | null
  error: string | null
}

export function measure(tris: Triangles) {
  const acc = new MeshAccumulator()
  for (let i = 0; i < tris.length; i += 9) {
    acc.add(
      tris[i] ?? 0,
      tris[i + 1] ?? 0,
      tris[i + 2] ?? 0,
      tris[i + 3] ?? 0,
      tris[i + 4] ?? 0,
      tris[i + 5] ?? 0,
      tris[i + 6] ?? 0,
      tris[i + 7] ?? 0,
      tris[i + 8] ?? 0,
    )
  }
  if (!acc.hasPoints) throw new MeshError('Keine gültigen Punkte')
  return { triangles: acc.triangles, size: acc.size(), volumeMm3: acc.volume() }
}

const SLICER = new Set(['lys', 'chitubox', 'ctb'])

export async function processFile(buf: Buffer, format: string): Promise<ProcessResult> {
  const result: ProcessResult = {
    triangles: null,
    size: null,
    volumeMm3: null,
    shells: null,
    openEdges: null,
    thumbPng: null,
    sheetPng: null,
    viewStl: null,
    vector: null,
    error: null,
  }
  if (SLICER.has(format)) {
    const preview = slicerPreview(buf, format)
    if (preview) result.thumbPng = 'png' in preview ? preview.png : encodePng(preview.rgb, preview.w, preview.h)
  }
  let tris: Triangles
  try {
    tris = await readTriangles(buf, format)
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
    return result
  }
  try {
    Object.assign(result, measure(tris))
    const pc = pieces(tris)
    result.shells = pc.count
    result.openEdges = openEdges(tris)
    if (SLICER.has(format)) result.viewStl = writeStl(tris)
    const sheet = renderSheet(tris, 256)
    result.sheetPng = encodePng(sheet.rgb, sheet.width, sheet.height)
    if (!result.thumbPng) {
      const hero = renderView(tris, VIEWS[0], 384)
      result.thumbPng = encodePng(hero.rgb, hero.size, hero.size)
    }
    if (result.size) result.vector = similarityVector(sheet.views, result.size)
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }
  return result
}
