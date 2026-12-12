/**
 * Dateien annehmen: Typ am Inhalt prüfen, speichern, Teiletyp/Supports/Titel aus dem Namen erkennen.
 * Archive (ZIP, RAR, 7z, auch verschachtelt) werden ausgepackt. Die eigentliche 3D-Auswertung (Maße, Bilder …)
 * passiert danach im Hintergrund (processing.ts), damit ein großer Upload nicht ewig auf Antwort wartet.
 */
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  ARCHIVE_FORMATS,
  type FileKind,
  IMAGE_FORMATS,
  MESH_FORMATS,
  OTHER_FORMATS,
  SLICER_FORMATS,
} from '@3dino/shared'
import { UnsupportedFileError } from '../errors.ts'
import { extractArchiveFile, extractArchiveStream } from '../mesh/archive.ts'
import { extractZip, type ZipLimits } from '../mesh/zip.ts'
import { cleanFilename, detectImage, extensionOf, looksLikeText, looksLikeZip } from '../storage/filetypes.ts'
import { FileMeter } from '../storage/meter.ts'
import type { FileStorage } from '../storage/types.ts'
import { cleanTitle, detectPart, detectSupport, NO_PRINT, splitPath } from './tags.ts'

export interface StoredModelFile {
  kind: FileKind
  originalName: string
  storageKey: string
  format: string
  sizeBytes: number
  sha256: string
  sha1: string
  dir: string
  title: string
  part: string | null
  support: 'presupported' | 'unsupported' | null
  tags: string | null
  renderState: 'pending' | 'skipped'
  analysisError: string | null
}

const FILE_EXTENSIONS = [...MESH_FORMATS, ...SLICER_FORMATS, ...OTHER_FORMATS, ...IMAGE_FORMATS, 'jpeg']
const ALL_EXTENSIONS = [...FILE_EXTENSIONS, ...ARCHIVE_FORMATS]
const MAX_NESTING = 2

function kindOf(format: string): FileKind | null {
  if ((MESH_FORMATS as readonly string[]).includes(format)) return 'mesh'
  if ((SLICER_FORMATS as readonly string[]).includes(format)) return 'slicer'
  if ((OTHER_FORMATS as readonly string[]).includes(format)) return 'other'
  if ((IMAGE_FORMATS as readonly string[]).includes(format)) return 'image'
  return null
}

function contentMatches(kind: FileKind, format: string, head: Buffer): boolean {
  if (kind === 'image') return detectImage(head)?.format === format
  if (format === '3mf') return looksLikeZip(head)
  if (format === 'obj') return looksLikeText(head)
  if (format === 'blend') {
    // unkomprimiert "BLENDER", sonst gzip oder zstd
    const magic = head.subarray(0, 7).toString('latin1')
    return magic === 'BLENDER' || (head[0] === 0x1f && head[1] === 0x8b) || head.readUInt32LE(0) === 0xfd2fb528
  }
  return true
}

/** Speichert eine einzelne Datei (keine Archive). name darf einen Pfad enthalten ("Kit/heads/kopf.stl"). */
export async function storeModelFile(
  storage: FileStorage,
  name: string,
  stream: Readable,
  maxBytes: number,
): Promise<StoredModelFile> {
  const originalName = name.slice(-300)
  let format = extensionOf(originalName)
  if (format === 'jpeg') format = 'jpg'
  const kind = kindOf(format)
  if (!kind) {
    stream.resume()
    throw new UnsupportedFileError(`${originalName}: Dateityp .${format || '?'} wird nicht unterstützt.`)
  }
  const storageKey = `models/files/${randomUUID()}.${format}`
  const saved = await storage.save(storageKey, stream, maxBytes)
  if (saved.size === 0 || !contentMatches(kind, format, saved.head)) {
    await storage.delete(storageKey)
    throw new UnsupportedFileError(`${originalName}: Der Inhalt passt nicht zur Endung .${format}.`)
  }
  const { dir, name: base } = splitPath(originalName)
  const printable = kind === 'mesh' || kind === 'slicer' || kind === 'other'
  return {
    kind,
    originalName,
    storageKey,
    format,
    sizeBytes: saved.size,
    sha256: saved.sha256,
    sha1: saved.sha1,
    dir: dir.slice(-300),
    title: cleanTitle(base).slice(0, 200),
    part: printable ? detectPart(base, dir) : null,
    support: printable ? detectSupport(base, dir) : null,
    tags: printable && NO_PRINT.test(base) ? 'do not print' : null,
    renderState: kind === 'mesh' || kind === 'slicer' ? 'pending' : 'skipped',
    analysisError: null,
  }
}

/** Ein Archiv auf der Platte auspacken, verschachtelte Archive eingeschlossen */
async function storeArchiveEntries(
  storage: FileStorage,
  prefix: string,
  ext: string,
  source: { stream: Readable } | { file: string },
  limits: ZipLimits,
  depth: number,
  onStored: (file: StoredModelFile) => void,
): Promise<number> {
  const onEntry = async (entry: { name: string; stream: Readable }) => {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name
    const inner = extensionOf(entry.name)
    if ((ARCHIVE_FORMATS as readonly string[]).includes(inner)) {
      if (depth >= MAX_NESTING) {
        entry.stream.resume()
        return
      }
      // Ordnername = Archivname ohne Endung, damit die Teile gruppiert bleiben
      await storeNested(storage, name.replace(/\.[a-z0-9]+$/i, ''), inner, entry.stream, limits, depth + 1, onStored)
      return
    }
    onStored(await storeModelFile(storage, name, entry.stream, limits.maxEntryBytes))
  }
  if (ext === 'zip') {
    if ('file' in source) {
      const { createReadStream } = await import('node:fs')
      return extractZip(createReadStream(source.file), ALL_EXTENSIONS, limits, onEntry)
    }
    return extractZip(source.stream, ALL_EXTENSIONS, limits, onEntry)
  }
  if ('file' in source) return extractArchiveFile(source.file, ALL_EXTENSIONS, limits, onEntry)
  return extractArchiveStream(source.stream, ext, ALL_EXTENSIONS, limits, onEntry)
}

async function storeNested(
  storage: FileStorage,
  prefix: string,
  ext: string,
  stream: Readable,
  limits: ZipLimits,
  depth: number,
  onStored: (file: StoredModelFile) => void,
): Promise<number> {
  const dir = await mkdtemp(path.join(tmpdir(), '3dino-nest-'))
  const file = path.join(dir, `inner.${ext}`)
  try {
    await pipeline(stream, new FileMeter(limits.maxEntryBytes), createWriteStream(file))
    return await storeArchiveEntries(storage, prefix, ext, { file }, limits, depth, onStored)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** Nimmt eine hochgeladene Datei an: Archive werden ausgepackt, alles andere direkt gespeichert. */
export async function storeUpload(
  storage: FileStorage,
  filename: string,
  stream: Readable,
  limits: ZipLimits,
  onStored: (file: StoredModelFile) => void,
): Promise<void> {
  const name = cleanFilename(filename)
  const ext = extensionOf(name)
  if ((ARCHIVE_FORMATS as readonly string[]).includes(ext)) {
    const count = await storeArchiveEntries(storage, '', ext, { stream }, limits, 0, onStored)
    if (count === 0) throw new UnsupportedFileError(`${name}: Das Archiv enthält keine Modell- oder Bilddateien.`)
    return
  }
  onStored(await storeModelFile(storage, name, stream, limits.maxEntryBytes))
}

/** Archiv aus der Bibliothek (Datei auf der Platte) */
export async function storeArchiveFile(
  storage: FileStorage,
  file: string,
  limits: ZipLimits,
  onStored: (file: StoredModelFile) => void,
): Promise<number> {
  return storeArchiveEntries(storage, '', extensionOf(file), { file }, limits, 0, onStored)
}
