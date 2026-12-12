/**
 * Exporte als ZIP-Download (statt in einen Ordner wie in der Desktop-App): Druckauftrag, Kitbash, Squad.
 * Die ZIP wird beim Herunterladen erzeugt (Stream), nichts bleibt auf dem Server liegen.
 */
import { buffer } from 'node:stream/consumers'
import type { KitbashExport, SquadExport } from '@3dino/shared'
import { inArray, sql } from 'drizzle-orm'
import yazl from 'yazl'
import type { Db } from '../db/client.ts'
import { modelFiles } from '../db/schema.ts'
import type { MeshPool } from '../mesh/pool.ts'
import type { FileStorage } from '../storage/types.ts'

/** Datei- und Ordnernamen, die auf Windows, macOS und Linux funktionieren */
export function safeName(s: string | null | undefined, fallback = 'datei'): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Steuerzeichen sollen ersetzt werden
  const clean = (s ?? '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[ .]+|[ .]+$/g, '')
  const dot = clean.lastIndexOf('.')
  let stem = clean
  let ext = ''
  if (dot > 0 && clean.length - dot <= 9) {
    stem = clean.slice(0, dot)
    ext = clean.slice(dot)
  }
  const out = stem.slice(0, 90 - ext.length).replace(/[ .]+$/, '') + ext
  return out && out !== ext ? out : fallback
}

interface ExportFile {
  id: number
  originalName: string
  title: string | null
  userEdited: boolean
  storageKey: string
  format: string
  sha256: string
  modelTitle: string
  factor: number | null
}

async function loadFiles(db: Db, ids: number[]): Promise<Map<number, ExportFile>> {
  if (!ids.length) return new Map()
  const rows = await db.execute<Record<string, unknown>>(sql`
    select f.id, f.original_name, f.title, f.user_edited, f.storage_key, f.format, f.sha256, m.title as model_title,
      (select s.factor from scale_fixes s where s.file_sha = f.sha256 and abs(s.factor - 1) > 0.001) as factor
    from model_files f join models m on m.id = f.model_id
    where f.id in (${sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    )})`)
  return new Map(
    rows.rows.map((r) => [
      Number(r.id),
      {
        id: Number(r.id),
        originalName: String(r.original_name),
        title: r.title === null ? null : String(r.title),
        userEdited: Boolean(r.user_edited),
        storageKey: String(r.storage_key),
        format: String(r.format),
        sha256: String(r.sha256),
        modelTitle: String(r.model_title),
        factor: r.factor === null ? null : Number(r.factor),
      },
    ]),
  )
}

/** Hält Namen in einer ZIP eindeutig ("kopf.stl", "kopf (2).stl" …) */
class Names {
  private used = new Set<string>()
  unique(dir: string, stem: string, ext: string): string {
    let name = `${dir}/${stem}${ext}`
    for (let i = 2; this.used.has(name.toLowerCase()); i++) name = `${dir}/${stem} (${i})${ext}`
    this.used.add(name.toLowerCase())
    return name
  }
}

const MESH_SCALABLE = new Set(['stl', 'obj', '3mf'])

/**
 * Datei für den Export: unverändert, oder mit Größenkorrektur als skalierte STL.
 * Slicer- und Blender-Dateien lassen sich nicht umrechnen: dann steht der Faktor im Begleittext.
 */
async function exportBytes(
  storage: FileStorage,
  pool: MeshPool,
  f: ExportFile,
  fix: boolean,
): Promise<{ data: Buffer; ext: string; note: string }> {
  const data = await buffer(await storage.open(f.storageKey))
  if (!fix || !f.factor) return { data, ext: `.${f.format}`, note: '' }
  if (!MESH_SCALABLE.has(f.format)) {
    return { data, ext: `.${f.format}`, note: `\tNICHT skaliert, im Slicer x${f.factor} einstellen` }
  }
  const stl = await pool.stl(data, { op: 'stl', format: f.format, factor: f.factor })
  return { data: stl, ext: '.stl', note: `\tskaliert x${f.factor}` }
}

function stemOf(f: ExportFile): string {
  const base = f.originalName.split('/').pop() ?? f.originalName
  const s = safeName(base, 'modell')
  const stem = s.replace(/\.[^.]+$/, '')
  // ein umbenanntes Teil wird unter seinem neuen Namen exportiert
  return f.userEdited && f.title ? safeName(f.title, stem) : stem
}

export interface ZipJob {
  zip: yazl.ZipFile
  /** läuft im Hintergrund weiter, während die ZIP schon gesendet wird */
  done: Promise<void>
}

function startZip(fill: (zip: yazl.ZipFile) => Promise<void>): ZipJob {
  const zip = new yazl.ZipFile()
  const done = fill(zip).then(
    () => zip.end(),
    (error) => {
      zip.addBuffer(
        Buffer.from(`Export abgebrochen: ${error instanceof Error ? error.message : error}\n`),
        'FEHLER.txt',
      )
      zip.end()
    },
  )
  return { zip, done }
}

/** Druckauftrag: Ordner je Kit, Dateien, print_job.txt mit Herkunft und Größenkorrekturen */
export function exportPrintJob(db: Db, storage: FileStorage, pool: MeshPool, fileIds: number[], fix: boolean): ZipJob {
  return startZip(async (zip) => {
    const files = await loadFiles(db, fileIds)
    const names = new Names()
    const lines: string[] = []
    const seen = new Map<string, string>()
    for (const id of fileIds) {
      const f = files.get(id)
      if (!f) continue
      const dir = safeName(f.modelTitle, 'kit')
      const key = `${dir}|${f.sha256}`
      if (seen.has(key)) continue // dieselbe Datei zweimal im selben Kit-Ordner bringt nichts
      try {
        const out = await exportBytes(storage, pool, f, fix)
        const name = names.unique(dir, stemOf(f), out.ext)
        seen.set(key, name)
        zip.addBuffer(out.data, name)
        lines.push(`${name}\t<- ${f.modelTitle}: ${f.originalName}${out.note}`)
      } catch (error) {
        lines.push(`FEHLER\t${f.originalName}: ${error instanceof Error ? error.message : error}`)
      }
    }
    zip.addBuffer(Buffer.from(`${lines.join('\n')}\n`), 'print_job.txt')
  })
}

/** Kitbash: jedes platzierte Teil einzeln gebacken, dazu ein zusammengesetztes Modell */
export function exportKitbash(db: Db, storage: FileStorage, pool: MeshPool, input: KitbashExport): ZipJob {
  return startZip(async (zip) => {
    const files = await loadFiles(
      db,
      input.parts.map((p) => p.fileId),
    )
    const lines: string[] = []
    const baked: Buffer[] = []
    let i = 0
    for (const p of input.parts) {
      i++
      const f = files.get(p.fileId)
      if (!f) continue
      const data = await buffer(await storage.open(f.storageKey))
      const stl = await pool.stl(data, { op: 'bake', format: f.format, matrix: p.matrix })
      const stem = safeName(`${String(i).padStart(2, '0')} ${p.slot ?? 'teil'} ${stemOf(f)}`, 'teil')
      zip.addBuffer(stl, `parts/${stem}.stl`)
      baked.push(stl)
      lines.push(`${stem}.stl\t<- ${f.modelTitle}: ${f.originalName}`)
    }
    zip.addBuffer(joinStl(baked), 'assembled.stl')
    zip.addBuffer(Buffer.from(`${lines.join('\n')}\n`), 'kitbash.txt')
  })
}

/** Mehrere binäre STLs zu einer zusammenfügen (Kopf 80 Bytes + Anzahl + je 50 Bytes) */
export function joinStl(parts: Buffer[]): Buffer {
  const count = parts.reduce((s, b) => s + b.readUInt32LE(80), 0)
  const head = Buffer.alloc(84)
  head.write('3Dino kitbash', 0, 'latin1')
  head.writeUInt32LE(count, 80)
  return Buffer.concat([head, ...parts.map((b) => b.subarray(84))])
}

/** Squad: ein Ordner je Mitglied, Anzahl im Namen, squad.txt als Übersicht */
export function exportSquad(db: Db, storage: FileStorage, pool: MeshPool, input: SquadExport): ZipJob {
  return startZip(async (zip) => {
    const files = await loadFiles(db, [...new Set(input.members.flatMap((m) => m.fileIds))])
    const names = new Names()
    const lines: string[] = []
    for (const m of input.members) {
      const dir = safeName(m.label, 'mitglied')
      for (const id of m.fileIds) {
        const f = files.get(id)
        if (!f) {
          lines.push(`${m.label}\tEine Datei gibt es nicht mehr`)
          continue
        }
        const count = m.counts?.[String(id)] ?? 1
        try {
          const out = await exportBytes(storage, pool, f, input.fixScale ?? false)
          const name = names.unique(dir, count > 1 ? `${stemOf(f)} x${count}` : stemOf(f), out.ext)
          zip.addBuffer(out.data, name)
          lines.push(`${m.label}\t${count}x\t${f.originalName}\t<- ${f.modelTitle}${out.note}`)
        } catch (error) {
          lines.push(`${m.label}\t${f.originalName}\tFEHLER (${error instanceof Error ? error.message : error})`)
        }
      }
    }
    zip.addBuffer(Buffer.from(`${lines.join('\n')}\n`), 'squad.txt')
  })
}

export async function fileFormats(db: Db, ids: number[]) {
  return db.select({ id: modelFiles.id, format: modelFiles.format }).from(modelFiles).where(inArray(modelFiles.id, ids))
}
