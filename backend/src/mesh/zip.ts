import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl-promise'
import { BadRequestError, FileTooLargeError } from '../errors.ts'
import { extensionOf } from '../storage/filetypes.ts'
import { FileMeter } from '../storage/meter.ts'
import { FileSizeLimitError } from '../storage/types.ts'

export interface ZipLimits {
  maxEntries: number
  /** maximale Größe je ausgepackter Datei */
  maxEntryBytes: number
  /** maximale Gesamtgröße aller ausgepackten Dateien */
  maxTotalBytes: number
}

export interface ZipEntry {
  /** Pfad innerhalb der ZIP, nur zur Anzeige ("Kit/heads/kopf.stl") */
  name: string
  stream: Readable
}

export const IGNORED = (name: string) => {
  const lower = name.toLowerCase()
  const base = lower.split('/').pop() ?? ''
  return lower.includes('__macosx/') || base.startsWith('._') || base === 'thumbs.db' || base === '.ds_store'
}

/** Ein Anzeigename aus dem ZIP-Pfad: ohne "..", ohne führende "/", ohne Steuerzeichen */
export function safeEntryName(name: string): string {
  const parts = name
    .replace(/\\/g, '/')
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Steuerzeichen sollen entfernt werden
  const clean = parts.map((p) => p.replace(/[\u0000-\u001f<>:"|?*]/g, ''))
  return clean.join('/').slice(-250)
}

/**
 * Packt eine ZIP aus (sie liegt dafür kurz in einer temporären Datei, weil das ZIP-Inhaltsverzeichnis am Ende steht)
 * und ruft `onEntry` für jede Datei mit erlaubter Endung auf.
 *
 * Schutz vor ZIP-Bomben: Anzahl und Größe werden beim Auspacken selbst gemessen, nicht nur aus den Angaben im
 * ZIP-Kopf übernommen (die können gefälscht sein).
 */
export async function extractZip(
  source: Readable,
  allowedExtensions: readonly string[],
  limits: ZipLimits,
  onEntry: (entry: ZipEntry) => Promise<void>,
): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), '3dino-zip-'))
  const file = path.join(dir, 'upload.zip')
  try {
    await pipeline(source, new FileMeter(limits.maxTotalBytes), createWriteStream(file))
    let zip: yauzl.ZipFile
    try {
      // Dateinamen werden nie als Pfad benutzt (safeEntryName), deshalb dürfen auch ".."-Namen durch.
      zip = await yauzl.open(file, { validateFilenames: false, validateEntrySizes: true })
    } catch {
      throw new BadRequestError('Die ZIP-Datei ist beschädigt oder keine ZIP.')
    }
    let count = 0
    let total = 0
    try {
      for await (const entry of zip) {
        if (entry.filename.endsWith('/') || IGNORED(entry.filename)) continue
        if (!allowedExtensions.includes(extensionOf(entry.filename))) continue
        if (++count > limits.maxEntries) {
          throw new BadRequestError(`Die ZIP enthält zu viele Dateien (höchstens ${limits.maxEntries}).`)
        }
        const meter = new FileMeter(Math.min(limits.maxEntryBytes, limits.maxTotalBytes - total))
        const raw = await entry.openReadStream()
        const stream = raw.pipe(meter)
        raw.on('error', (e) => stream.destroy(e))
        await onEntry({ name: safeEntryName(entry.filename), stream })
        total += meter.size
      }
    } catch (error) {
      if (error instanceof FileSizeLimitError) throw new FileTooLargeError(limits.maxEntryBytes)
      throw error
    } finally {
      await zip.close()
    }
    return count
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
