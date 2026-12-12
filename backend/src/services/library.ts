/**
 * Bestehende Modell-Bibliothek importieren (Port von pipeline/scan.py discover):
 * Jedes Archiv (ZIP, RAR, 7z) wird ein Kit; lose Modelldateien eines Ordners bilden zusammen ein Kit.
 * Der Ordner wird nur gelesen (in Docker read-only eingehängt), die Dateien werden in den Speicher kopiert.
 * Wiederholbar: unveränderte Quellen (gleiche Größe und Änderungszeit) werden übersprungen.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { ARCHIVE_FORMATS, IMAGE_FORMATS, MESH_FORMATS, OTHER_FORMATS, SLICER_FORMATS, type User } from '@3dino/shared'
import { eq } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.ts'
import { librarySources, modelFiles, models } from '../db/schema.ts'
import { IGNORED } from '../mesh/zip.ts'
import { extensionOf } from '../storage/filetypes.ts'
import type { FileStorage } from '../storage/types.ts'
import { type StoredModelFile, storeArchiveFile, storeModelFile } from './intake.ts'
import { addFiles, createModel, deleteUnusedRenders } from './models.ts'
import { cleanTitle } from './tags.ts'

const LOOSE = new Set<string>([...MESH_FORMATS, ...SLICER_FORMATS, ...OTHER_FORMATS])
const IMAGES = new Set<string>([...IMAGE_FORMATS, 'jpeg'])
const ARCHIVES = new Set<string>(ARCHIVE_FORMATS)

export interface LibraryStatus {
  running: boolean
  startedAt: string | null
  finishedAt: string | null
  total: number
  done: number
  current: string | null
  added: number
  updated: number
  skipped: number
  copies: number
  errors: string[]
}

interface Source {
  /** Pfad relativ zur Bibliothek (Archiv) oder Ordner + "/" (lose Dateien) */
  rel: string
  kind: 'archive' | 'loose'
  files: string[]
  size: number
  mtime: number
}

/** Findet alle Quellen. Unlesbare Ordner werden gemeldet, aber nicht als gelöscht behandelt. */
export async function discover(root: string): Promise<{ sources: Source[]; unreadable: string[] }> {
  const sources: Source[] = []
  const unreadable: string[] = []
  const walk = async (dir: string) => {
    let names: string[]
    try {
      names = (await readdir(dir)).sort()
    } catch {
      unreadable.push(path.relative(root, dir) || '.')
      return
    }
    const loose: string[] = []
    const images: string[] = []
    for (const name of names) {
      const full = path.join(dir, name)
      const rel = path.relative(root, full).split(path.sep).join('/')
      if (IGNORED(rel)) continue
      const st = await stat(full).catch(() => null)
      if (!st) continue
      if (st.isDirectory()) await walk(full)
      else if (st.isFile()) {
        const ext = extensionOf(name)
        if (ARCHIVES.has(ext))
          sources.push({ rel, kind: 'archive', files: [full], size: st.size, mtime: Math.round(st.mtimeMs) })
        else if (LOOSE.has(ext)) loose.push(full)
        else if (IMAGES.has(ext)) images.push(full)
      }
    }
    if (loose.length) {
      const all = [...loose, ...images]
      const stats = await Promise.all(all.map((f) => stat(f)))
      sources.push({
        rel: `${path.relative(root, dir).split(path.sep).join('/')}/`,
        kind: 'loose',
        files: all,
        size: stats.reduce((s, x) => s + x.size, 0),
        mtime: Math.round(Math.max(...stats.map((x) => x.mtimeMs))),
      })
    }
  }
  await walk(root)
  return { sources, unreadable }
}

async function sha1Of(file: string): Promise<string> {
  const h = createHash('sha1')
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer)
  return h.digest('hex')
}

export class LibraryImporter {
  status: LibraryStatus = {
    running: false,
    startedAt: null,
    finishedAt: null,
    total: 0,
    done: 0,
    current: null,
    added: 0,
    updated: 0,
    skipped: 0,
    copies: 0,
    errors: [],
  }
  private readonly db: Db
  private readonly storage: FileStorage
  private readonly log: FastifyBaseLogger
  private readonly limits: { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number }

  constructor(
    db: Db,
    storage: FileStorage,
    log: FastifyBaseLogger,
    limits: { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number },
  ) {
    this.db = db
    this.storage = storage
    this.log = log
    this.limits = limits
  }

  /** Startet im Hintergrund; onKit wird nach jedem neuen Kit aufgerufen (Auswertung anstoßen) */
  start(root: string, owner: User, onKit: () => void): boolean {
    if (this.status.running) return false
    this.status = {
      running: true,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      total: 0,
      done: 0,
      current: null,
      added: 0,
      updated: 0,
      skipped: 0,
      copies: 0,
      errors: [],
    }
    this.run(root, owner, onKit)
      .catch((error) => {
        this.status.errors.push(error instanceof Error ? error.message : String(error))
        this.log.error({ err: error }, 'Bibliotheks-Import fehlgeschlagen')
      })
      .finally(() => {
        this.status.running = false
        this.status.current = null
        this.status.finishedAt = new Date().toISOString()
      })
    return true
  }

  async run(root: string, owner: User, onKit: () => void): Promise<LibraryStatus> {
    const st = await stat(root).catch(() => null)
    // ein umbenannter Ordner darf nicht wie eine leere Bibliothek aussehen
    if (!st?.isDirectory()) throw new Error(`Bibliotheksordner nicht gefunden: ${root}. Es wurde nichts geändert.`)
    const { sources, unreadable } = await discover(root)
    for (const u of unreadable) this.status.errors.push(`Ordner nicht lesbar: ${u}`)
    this.status.total = sources.length
    const known = new Map((await this.db.select().from(librarySources)).map((r) => [r.path, r]))
    // gleiche Archive (gleiche Bytes) nur einmal importieren; zuerst sortierte Ordner, dann "New Stuff", dann "_duplicates"
    const rank = (rel: string) => {
      const top = rel.split('/')[0]
      return top === '_duplicates' ? 2 : top === 'New Stuff' ? 1 : 0
    }
    sources.sort((a, b) => rank(a.rel) - rank(b.rel) || a.rel.length - b.rel.length || a.rel.localeCompare(b.rel))
    const bySize = new Map<number, Source[]>()
    for (const s of sources.filter((x) => x.kind === 'archive')) bySize.set(s.size, [...(bySize.get(s.size) ?? []), s])
    const hashes = new Map<string, string>()
    for (const group of bySize.values()) {
      if (group.length < 2) continue
      for (const s of group) hashes.set(s.rel, await sha1Of(s.files[0] as string))
    }
    const firstByHash = new Map<string, string>()
    for (const s of sources) {
      this.status.current = s.rel
      const old = known.get(s.rel)
      try {
        const h = hashes.get(s.rel)
        const original = h ? firstByHash.get(h) : undefined
        if (h && !original) firstByHash.set(h, s.rel)
        if (original) {
          await this.record(s, old?.modelId ?? null, 'copy', `Kopie von ${original}`)
          this.status.copies++
        } else if (old && old.sizeBytes === s.size && old.mtimeMs === s.mtime && old.state !== 'error') {
          this.status.skipped++
        } else {
          await this.importSource(root, s, owner, old?.modelId ?? null)
          onKit()
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        this.status.errors.push(`${s.rel}: ${msg}`)
        await this.record(s, old?.modelId ?? null, 'error', msg.slice(0, 300))
      }
      this.status.done++
    }
    // Quellen, die verschwunden sind: Kits bleiben (ein abgezogenes Laufwerk sieht genauso aus wie gelöschte Dateien)
    return this.status
  }

  private async record(
    s: Source,
    modelId: number | null,
    state: 'done' | 'error' | 'empty' | 'copy',
    error: string | null,
  ) {
    const values = { path: s.rel, sizeBytes: s.size, mtimeMs: s.mtime, modelId, state, error, scannedAt: new Date() }
    await this.db.insert(librarySources).values(values).onConflictDoUpdate({ target: librarySources.path, set: values })
  }

  private async importSource(root: string, s: Source, owner: User, existing: number | null): Promise<void> {
    const stored: StoredModelFile[] = []
    try {
      if (s.kind === 'archive') {
        await storeArchiveFile(this.storage, s.files[0] as string, this.limits, (f) => stored.push(f))
      } else {
        for (const file of s.files) {
          const rel = path.relative(path.join(root, s.rel), file).split(path.sep).join('/')
          stored.push(await storeModelFile(this.storage, rel, createReadStream(file), this.limits.maxEntryBytes))
        }
      }
    } catch (error) {
      await Promise.all(stored.map((f) => this.storage.delete(f.storageKey)))
      throw error
    }
    if (!stored.some((f) => f.kind !== 'image')) {
      await Promise.all(stored.map((f) => this.storage.delete(f.storageKey)))
      await this.record(s, existing, 'empty', 'enthält keine Modelldateien')
      return
    }
    const title =
      s.kind === 'archive'
        ? cleanTitle(path.basename(s.rel))
        : cleanTitle(s.rel.replace(/\/$/, '').split('/').pop() || 'Bibliothek')
    const folder = s.rel.includes('/') ? (s.rel.split('/')[0] ?? null) : 'Bibliothek'
    let modelId = existing
    const [still] = modelId ? await this.db.select({ id: models.id }).from(models).where(eq(models.id, modelId)) : []
    if (still && modelId) {
      // geänderte Quelle: Dateien austauschen, Kit-Angaben (Titel, Fraktion …) behalten
      const old = await this.db
        .select({ key: modelFiles.storageKey, sha: modelFiles.sha256 })
        .from(modelFiles)
        .where(eq(modelFiles.modelId, modelId))
      await this.db.delete(modelFiles).where(eq(modelFiles.modelId, modelId))
      await addFiles(this.db, modelId, stored)
      await Promise.all(old.map((f) => this.storage.delete(f.key)))
      await deleteUnusedRenders(
        this.db,
        this.storage,
        old.map((f) => f.sha),
      )
      this.status.updated++
    } else {
      modelId = await createModel(this.db, owner, { title, folder, source: s.rel }, stored)
      this.status.added++
    }
    await this.record(s, modelId, 'done', null)
  }
}

/** Für die Verwaltungsseite: Übersicht der importierten Quellen */
export async function librarySummary(db: Db) {
  const rows = await db
    .select({ state: librarySources.state, path: librarySources.path, error: librarySources.error })
    .from(librarySources)
  const count = (s: string) => rows.filter((r) => r.state === s).length
  return {
    sources: rows.length,
    done: count('done'),
    copies: count('copy'),
    empty: count('empty'),
    errors: rows.filter((r) => r.state === 'error').map((r) => ({ path: r.path, error: r.error })),
  }
}
