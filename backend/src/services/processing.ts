/**
 * Hintergrund-Auswertung: Jede neue Modell- oder Slicer-Datei bekommt Maße, Stücke, offene Kanten,
 * Vorschaubild, 6-Ansichten-Bild, Ähnlichkeitsvektor und (bei Slicer-Dateien) eine STL für den Viewer.
 * Danach werden pro Kit die Regeln der Desktop-Pipeline angewendet: ganzes Modell, Basengröße, Größenkorrektur.
 *
 * Gerenderte Dateien liegen unter renders/<sha256>/…: gleiche Datei = gleiche Bilder, auch in mehreren Kits.
 */
import { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import { TAG_CHECK_SIZE } from '@3dino/shared'
import { and, eq, inArray, ne } from 'drizzle-orm'
import type { FastifyBaseLogger } from 'fastify'
import type { Db } from '../db/client.ts'
import { modelFiles, models, scaleFixes, similarVectors } from '../db/schema.ts'
import { MeshPool } from '../mesh/pool.ts'
import type { FileStorage } from '../storage/types.ts'
import { computeScaleFixes } from './scalefix.ts'
import { addTag, detectBase, FIGURE_CATEGORIES, hasTag, sizeSuspects } from './tags.ts'

/** Größer wird nicht im Arbeitsspeicher ausgewertet (Download geht trotzdem) */
export const MAX_PROCESS_BYTES = 1024 * 1024 * 1024

export async function readStored(storage: FileStorage, key: string): Promise<Buffer> {
  return buffer(await storage.open(key))
}

export const renderKey = (sha256: string, name: string) => `renders/${sha256}/${name}`

export class Processor {
  private pool: MeshPool | null = null
  private running: Promise<number> | null = null
  private again = false
  private closed = false
  private readonly db: Db
  private readonly storage: FileStorage
  private readonly log: FastifyBaseLogger
  private readonly poolSize: number | undefined

  constructor(db: Db, storage: FileStorage, log: FastifyBaseLogger, poolSize?: number) {
    this.db = db
    this.storage = storage
    this.log = log
    this.poolSize = poolSize
  }

  /** Worker-Pool erst bei Bedarf starten (Tests und reine API-Starts brauchen keinen) */
  get meshPool(): MeshPool {
    this.pool ??= new MeshPool(this.poolSize)
    return this.pool
  }

  /** Startet die Verarbeitung im Hintergrund (oder merkt sich, dass danach noch einmal gesucht werden soll) */
  kick(): void {
    if (this.closed) return
    if (this.running) {
      this.again = true
      return
    }
    this.running = this.drain()
      .catch((error) => {
        this.log.error({ err: error }, 'Auswertung fehlgeschlagen')
        return 0
      })
      .finally(() => {
        this.running = null
        if (this.again) {
          this.again = false
          this.kick()
        }
      })
  }

  /** Verarbeitet alles, was offen ist, und wartet darauf (für Tests und die CLI) */
  async runUntilIdle(): Promise<number> {
    if (this.running) await this.running
    return this.drain()
  }

  async close(): Promise<void> {
    this.closed = true
    if (this.running) await this.running.catch(() => undefined)
    await this.pool?.close()
    this.pool = null
  }

  /** Dateien, die beim Absturz des Servers mitten in der Arbeit waren, bleiben "pending" und kommen hier dran */
  private async drain(): Promise<number> {
    let done = 0
    for (;;) {
      if (this.closed) return done
      const batch = await this.db
        .select()
        .from(modelFiles)
        .where(eq(modelFiles.renderState, 'pending'))
        .orderBy(modelFiles.id)
        .limit(8)
      if (!batch.length) return done
      const touched = new Set<number>()
      await Promise.all(
        batch.map(async (f) => {
          await this.processOne(f)
          touched.add(f.modelId)
        }),
      )
      for (const id of touched) await finalizeModel(this.db, id)
      done += batch.length
    }
  }

  private async processOne(f: typeof modelFiles.$inferSelect): Promise<void> {
    // Dieselbe Datei wurde schon ausgewertet: Ergebnisse übernehmen, Bilder liegen schon unter ihrer SHA
    const [twin] = await this.db
      .select()
      .from(modelFiles)
      .where(
        and(
          eq(modelFiles.sha256, f.sha256),
          ne(modelFiles.id, f.id),
          inArray(modelFiles.renderState, ['done', 'error']),
        ),
      )
      .limit(1)
    if (twin) {
      await this.db
        .update(modelFiles)
        .set({
          triangles: twin.triangles,
          sizeX: twin.sizeX,
          sizeY: twin.sizeY,
          sizeZ: twin.sizeZ,
          volumeMm3: twin.volumeMm3,
          shells: twin.shells,
          openEdges: twin.openEdges,
          viewKey: twin.viewKey,
          analysisError: twin.analysisError,
          renderState: twin.renderState,
        })
        .where(eq(modelFiles.id, f.id))
      return
    }
    if (f.sizeBytes > MAX_PROCESS_BYTES) {
      await this.db
        .update(modelFiles)
        .set({ renderState: 'error', analysisError: 'Zu groß für die Vorschau (über 1 GB). Download geht trotzdem.' })
        .where(eq(modelFiles.id, f.id))
      return
    }
    try {
      const data = await readStored(this.storage, f.storageKey)
      const r = await this.meshPool.run(data, f.format)
      const save = (name: string, buf: Buffer | null) =>
        buf ? this.storage.save(renderKey(f.sha256, name), Readable.from([buf])) : null
      await Promise.all([save('thumb.png', r.thumbPng), save('sheet.png', r.sheetPng), save('view.stl', r.viewStl)])
      if (r.vector) {
        await this.db
          .insert(similarVectors)
          .values({ fileSha: f.sha256, vec: r.vector })
          .onConflictDoUpdate({ target: similarVectors.fileSha, set: { vec: r.vector } })
      }
      await this.db
        .update(modelFiles)
        .set({
          triangles: r.triangles,
          sizeX: r.size?.x ?? null,
          sizeY: r.size?.y ?? null,
          sizeZ: r.size?.z ?? null,
          volumeMm3: r.volumeMm3,
          shells: r.shells,
          openEdges: r.openEdges,
          viewKey: r.viewStl ? renderKey(f.sha256, 'view.stl') : null,
          analysisError: r.error?.slice(0, 300) ?? null,
          renderState: r.thumbPng ? 'done' : 'error',
        })
        .where(eq(modelFiles.id, f.id))
    } catch (error) {
      this.log.warn({ err: error, file: f.id }, 'Datei konnte nicht ausgewertet werden')
      await this.db
        .update(modelFiles)
        .set({
          renderState: 'error',
          analysisError: (error instanceof Error ? error.message : String(error)).slice(0, 300),
        })
        .where(eq(modelFiles.id, f.id))
    }
  }
}

/**
 * Regeln pro Kit, nach der Auswertung (Port aus pipeline/finalize.py und scale_fix.py).
 * Von Hand bearbeitete Teile (user_edited) werden nicht verändert.
 */
export async function finalizeModel(db: Db, modelId: number): Promise<void> {
  const [kit] = await db.select().from(models).where(eq(models.id, modelId))
  if (!kit) return
  const files = await db.select().from(modelFiles).where(eq(modelFiles.modelId, modelId))
  const printable = files.filter((f) => f.kind === 'mesh' || f.kind === 'slicer')
  const meshes = files.filter((f) => f.kind === 'mesh')
  const sizeOf = (f: (typeof files)[number]) =>
    f.sizeX === null || f.sizeY === null || f.sizeZ === null ? null : { x: f.sizeX, y: f.sizeY, z: f.sizeZ }
  const suspects = sizeSuspects(
    printable.map((f) => ({ id: f.id, name: f.originalName.split('/').pop() ?? '', part: f.part, size: sizeOf(f) })),
  )
  for (const f of printable) {
    if (f.userEdited) continue
    const size =
      f.sizeX === null || f.sizeY === null || f.sizeZ === null ? null : { x: f.sizeX, y: f.sizeY, z: f.sizeZ }
    let part = f.part
    // Ein Kit mit nur einem Modell in einer Figuren-/Fahrzeug-Kategorie ist ein ganzes Modell, egal wie die Datei heißt
    if (f.kind === 'mesh' && meshes.length === 1 && FIGURE_CATEGORIES.includes(kit.category ?? '')) part = 'Full model'
    const baseMm = part === 'Base' ? detectBase(size) : null
    let tags = f.tags
    if (suspects.has(f.id) && !hasTag(tags, TAG_CHECK_SIZE)) tags = addTag(tags, TAG_CHECK_SIZE)
    if (part !== f.part || baseMm !== f.baseMm || tags !== f.tags) {
      await db.update(modelFiles).set({ part, baseMm, tags }).where(eq(modelFiles.id, f.id))
      Object.assign(f, { part, baseMm, tags })
    }
  }
  // Größenkorrekturen: automatische neu berechnen, eigene Angaben (source = user) bleiben
  const measured = printable.filter((f) => f.sizeX !== null && f.sizeY !== null && f.sizeZ !== null && !f.analysisError)
  const shas = measured.map((f) => f.sha256)
  if (!shas.length) return
  const userFixes = await db
    .select({ sha: scaleFixes.fileSha })
    .from(scaleFixes)
    .where(and(inArray(scaleFixes.fileSha, shas), eq(scaleFixes.source, 'user')))
  const own = new Set(userFixes.map((r) => r.sha))
  await db.delete(scaleFixes).where(and(inArray(scaleFixes.fileSha, shas), eq(scaleFixes.source, 'auto')))
  const fixes = computeScaleFixes(
    measured.map((f) => ({
      sha256: f.sha256,
      name: f.originalName.split('/').pop() ?? f.originalName,
      part: f.part,
      triangles: f.triangles,
      size: { x: f.sizeX ?? 0, y: f.sizeY ?? 0, z: f.sizeZ ?? 0 },
      flagged: hasTag(f.tags, TAG_CHECK_SIZE),
    })),
  ).filter((x) => !own.has(x.sha256) && Number.isFinite(x.factor) && x.factor > 0)
  if (fixes.length) {
    await db
      .insert(scaleFixes)
      .values(
        fixes.map((x) => ({
          fileSha: x.sha256,
          factor: x.factor,
          why: x.why,
          fromMm: x.fromMm,
          toMm: x.toMm,
          source: 'auto' as const,
        })),
      )
      .onConflictDoNothing()
  }
}
