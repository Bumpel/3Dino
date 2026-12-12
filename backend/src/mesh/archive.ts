/**
 * RAR- und 7z-Archive über das Programm 7-Zip (Paket "7zip"; im Docker-Image installiert).
 * Ablauf: Inhaltsverzeichnis lesen und Grenzen prüfen, in einen Temp-Ordner auspacken, Dateien einzeln weitergeben.
 * Nur normale Dateien werden weitergegeben (keine Links), Namen nie als Pfad benutzt.
 */
import { execFile } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { BadRequestError } from '../errors.ts'
import { extensionOf } from '../storage/filetypes.ts'
import { FileMeter } from '../storage/meter.ts'
import { IGNORED, safeEntryName, type ZipEntry, type ZipLimits } from './zip.ts'

const run = promisify(execFile)
export const SEVEN_ZIP = process.env.SEVEN_ZIP_BIN ?? '7z'

/** Ist 7-Zip installiert? (Ohne 7-Zip werden RAR/7z mit einer verständlichen Meldung abgelehnt.) */
export async function sevenZipAvailable(): Promise<boolean> {
  try {
    await run(SEVEN_ZIP, ['i'], { maxBuffer: 4 << 20 })
    return true
  } catch {
    return false
  }
}

interface ListedEntry {
  path: string
  size: number
  folder: boolean
}

export async function listArchive(file: string): Promise<ListedEntry[]> {
  let stdout: string
  try {
    ;({ stdout } = await run(SEVEN_ZIP, ['l', '-slt', '-ba', '-p-', file], { maxBuffer: 64 << 20 }))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new BadRequestError('RAR- und 7z-Archive brauchen 7-Zip auf dem Server (im Docker-Image enthalten).')
    }
    throw new BadRequestError('Das Archiv ist beschädigt, verschlüsselt oder kein RAR/7z.')
  }
  const out: ListedEntry[] = []
  for (const block of stdout.split(/\r?\n\r?\n/)) {
    const get = (k: string) => new RegExp(`^${k} = (.*)$`, 'm').exec(block)?.[1]
    const p = get('Path')
    if (!p) continue
    out.push({
      path: p,
      size: Number(get('Size') ?? 0),
      folder: get('Folder') === '+' || (get('Attributes') ?? '').includes('D'),
    })
  }
  return out
}

/** Packt ein RAR/7z aus (die Datei liegt schon auf der Platte) und ruft onEntry für jede passende Datei auf. */
export async function extractArchiveFile(
  file: string,
  allowedExtensions: readonly string[],
  limits: ZipLimits,
  onEntry: (entry: ZipEntry) => Promise<void>,
): Promise<number> {
  const entries = (await listArchive(file)).filter(
    (e) => !e.folder && !IGNORED(e.path) && allowedExtensions.includes(extensionOf(e.path)),
  )
  if (entries.length > limits.maxEntries) {
    throw new BadRequestError(`Das Archiv enthält zu viele Dateien (höchstens ${limits.maxEntries}).`)
  }
  const total = entries.reduce((s, e) => s + e.size, 0)
  if (total > limits.maxTotalBytes || entries.some((e) => e.size > limits.maxEntryBytes)) {
    throw new BadRequestError('Das Archiv ist ausgepackt zu groß.')
  }
  const out = await mkdtemp(path.join(tmpdir(), '3dino-7z-'))
  try {
    try {
      await run(SEVEN_ZIP, ['x', '-y', '-bd', '-p-', '-snl-', `-o${out}`, file], { maxBuffer: 64 << 20 })
    } catch {
      throw new BadRequestError('Das Archiv lässt sich nicht auspacken (beschädigt oder verschlüsselt).')
    }
    let count = 0
    let used = 0
    const walk = async (dir: string, rel: string): Promise<void> => {
      for (const name of (await readdir(dir)).sort()) {
        const full = path.join(dir, name)
        const st = await lstat(full)
        const relName = rel ? `${rel}/${name}` : name
        if (st.isDirectory()) await walk(full, relName)
        else if (st.isFile() && !IGNORED(relName) && allowedExtensions.includes(extensionOf(name))) {
          if (++count > limits.maxEntries) throw new BadRequestError('Das Archiv enthält zu viele Dateien.')
          // Größen noch einmal selbst messen: Angaben im Archivkopf können falsch sein
          used += st.size
          if (st.size > limits.maxEntryBytes || used > limits.maxTotalBytes) {
            throw new BadRequestError('Das Archiv ist ausgepackt zu groß.')
          }
          await onEntry({ name: safeEntryName(relName), stream: createReadStream(full) })
        }
      }
    }
    await walk(out, '')
    return count
  } finally {
    await rm(out, { recursive: true, force: true })
  }
}

/** Wie extractArchiveFile, aber aus einem Stream (Upload): erst in eine Temp-Datei schreiben */
export async function extractArchiveStream(
  source: Readable,
  ext: string,
  allowedExtensions: readonly string[],
  limits: ZipLimits,
  onEntry: (entry: ZipEntry) => Promise<void>,
): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), '3dino-arc-'))
  const file = path.join(dir, `upload.${ext}`)
  try {
    await pipeline(source, new FileMeter(limits.maxTotalBytes), createWriteStream(file))
    return await extractArchiveFile(file, allowedExtensions, limits, onEntry)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
