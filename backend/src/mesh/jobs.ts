/**
 * Alle rechenintensiven Mesh-Aufgaben, die im Worker-Thread laufen.
 * Jede Aufgabe bekommt den Dateiinhalt als Buffer und liefert Daten zurück, die sich per postMessage verschicken lassen.
 */
import { simplify } from './lite.ts'
import { type ProcessResult, processFile } from './process.ts'
import { findSockets, type Socket } from './sockets.ts'
import { bake, scaleTriangles, writeStl } from './stlwrite.ts'
import { pieces } from './topology.ts'
import { readTriangles, triangleCount } from './triangles.ts'

export type MeshJob =
  | { op: 'process'; format: string }
  /** leichtere STL für Szenen mit vielen Teilen (Kitbash, ganzes Kit) */
  | { op: 'lite'; format: string; target: number }
  /** Viewer-Datei: STL in denselben Koordinaten wie die Vorschaubilder (Z oben) */
  | { op: 'stl'; format: string; factor?: number }
  | { op: 'sockets'; format: string }
  | { op: 'pieces'; format: string }
  | { op: 'bake'; format: string; matrix: number[] }

export type MeshJobResult =
  | { op: 'process'; result: ProcessResult }
  | { op: 'stl'; stl: Uint8Array; triangles: number }
  | { op: 'sockets'; sockets: Socket[] }
  | { op: 'pieces'; labels: Uint16Array; count: number }

export async function runJob(buf: Buffer, job: MeshJob): Promise<MeshJobResult> {
  if (job.op === 'process') return { op: 'process', result: await processFile(buf, job.format) }
  const tris = await readTriangles(buf, job.format)
  switch (job.op) {
    case 'lite': {
      const lite = triangleCount(tris) > job.target ? simplify(tris, job.target) : tris
      return { op: 'stl', stl: writeStl(lite), triangles: triangleCount(lite) }
    }
    case 'stl': {
      const t = job.factor && job.factor !== 1 ? scaleTriangles(tris, job.factor) : tris
      return { op: 'stl', stl: writeStl(t), triangles: triangleCount(t) }
    }
    case 'bake': {
      const t = bake(tris, job.matrix)
      return { op: 'stl', stl: writeStl(t), triangles: triangleCount(t) }
    }
    case 'sockets':
      return { op: 'sockets', sockets: findSockets(tris) }
    case 'pieces': {
      const p = pieces(tris)
      return { op: 'pieces', labels: p.labels, count: p.count }
    }
  }
}
