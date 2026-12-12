import { randomUUID } from 'node:crypto'
import type { Readable } from 'node:stream'
import type {
  ModelDetail,
  ModelFacets,
  ModelFile,
  ModelList,
  ModelListQuery,
  ModelMeta,
  ModelSummary,
  ModelUpdate,
  User,
} from '@3dino/shared'
import {
  IMAGE_FORMATS,
  MESH_FORMATS,
  modelListQuerySchema,
  modelMetaSchema,
  modelUpdateSchema,
  titleFromFilename,
} from '@3dino/shared'
import { and, asc, desc, eq, exists, ilike, inArray, isNull, or, type SQL, sql } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { modelFiles, models, users } from '../db/schema.ts'
import { ForbiddenError, NotFoundError, UnsupportedFileError } from '../errors.ts'
import { analyzeObj } from '../mesh/obj.ts'
import { analyzeStl } from '../mesh/stl.ts'
import { extractZip, type ZipLimits } from '../mesh/zip.ts'
import { cleanFilename, detectImage, extensionOf, looksLikeText, looksLikeZip } from '../storage/filetypes.ts'
import type { FileStorage } from '../storage/types.ts'
import { escapeLike } from './search.ts'

export const FORMAT_CONTENT_TYPES: Record<string, string> = {
  stl: 'model/stl',
  obj: 'model/obj',
  '3mf': 'model/3mf',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
}

export interface StoredModelFile {
  kind: 'mesh' | 'image'
  originalName: string
  storageKey: string
  format: string
  sizeBytes: number
  sha256: string
  triangles: number | null
  sizeX: number | null
  sizeY: number | null
  sizeZ: number | null
  volumeMm3: number | null
  analysisError: string | null
}

/** Speichert eine Modell- oder Bilddatei, prüft den Inhalt und wertet Meshes aus (Maße, Dreiecke, Volumen). */
export async function storeModelFile(
  storage: FileStorage,
  name: string,
  stream: Readable,
  maxBytes: number,
): Promise<StoredModelFile> {
  const originalName = name.slice(0, 300)
  let format = extensionOf(originalName)
  if (format === 'jpeg') format = 'jpg'
  const isMesh = (MESH_FORMATS as readonly string[]).includes(format)
  const isImage = (IMAGE_FORMATS as readonly string[]).includes(format)
  if (!isMesh && !isImage) {
    stream.resume()
    throw new UnsupportedFileError(`${originalName}: Dateityp .${format || '?'} wird nicht unterstützt.`)
  }
  const storageKey = `models/files/${randomUUID()}.${format}`
  const saved = await storage.save(storageKey, stream, maxBytes)
  const contentOk =
    saved.size > 0 &&
    (isImage
      ? detectImage(saved.head)?.format === format
      : format === '3mf'
        ? looksLikeZip(saved.head)
        : format === 'obj'
          ? looksLikeText(saved.head)
          : true)
  if (!contentOk) {
    await storage.delete(storageKey)
    throw new UnsupportedFileError(`${originalName}: Der Inhalt passt nicht zur Endung .${format}.`)
  }
  const file: StoredModelFile = {
    kind: isMesh ? 'mesh' : 'image',
    originalName,
    storageKey,
    format,
    sizeBytes: saved.size,
    sha256: saved.sha256,
    triangles: null,
    sizeX: null,
    sizeY: null,
    sizeZ: null,
    volumeMm3: null,
    analysisError: null,
  }
  if (format === 'stl' || format === 'obj') {
    try {
      const source = await storage.open(storageKey)
      const result = format === 'stl' ? await analyzeStl(source, saved.size) : await analyzeObj(source)
      file.triangles = result.triangles
      file.sizeX = result.size.x
      file.sizeY = result.size.y
      file.sizeZ = result.size.z
      file.volumeMm3 = result.volumeMm3
    } catch (error) {
      // Die Datei bleibt trotzdem gespeichert (Download geht), nur ohne Maße.
      file.analysisError = (error instanceof Error ? error.message : String(error)).slice(0, 300)
    }
  }
  return file
}

/** Nimmt eine hochgeladene Datei an: ZIPs werden ausgepackt, alles andere direkt gespeichert. */
export async function storeUpload(
  storage: FileStorage,
  filename: string,
  stream: Readable,
  limits: ZipLimits,
  onStored: (file: StoredModelFile) => void,
): Promise<void> {
  const name = cleanFilename(filename)
  if (extensionOf(name) === 'zip') {
    const count = await extractZip(stream, [...MESH_FORMATS, ...IMAGE_FORMATS, 'jpeg'], limits, async (entry) => {
      onStored(await storeModelFile(storage, entry.name, entry.stream, limits.maxEntryBytes))
    })
    if (count === 0) throw new UnsupportedFileError(`${name}: Die ZIP enthält keine STL-, OBJ-, 3MF- oder Bilddateien.`)
    return
  }
  onStored(await storeModelFile(storage, name, stream, limits.maxEntryBytes))
}

type ModelRow = typeof models.$inferSelect
type FileRow = typeof modelFiles.$inferSelect

function canEdit(user: User, ownerId: number): boolean {
  return user.role === 'admin' || user.id === ownerId
}

function thumbnailUrl(row: Pick<ModelRow, 'id' | 'thumbnailKey'>): string | null {
  if (!row.thumbnailKey) return null
  const version = row.thumbnailKey.split('/').pop()?.split('.')[0] ?? ''
  return `/api/models/${row.id}/thumbnail?v=${version}`
}

function toFile(row: FileRow): ModelFile {
  return {
    id: row.id,
    kind: row.kind,
    originalName: row.originalName,
    format: row.format,
    sizeBytes: row.sizeBytes,
    position: row.position,
    triangles: row.triangles,
    size:
      row.sizeX === null || row.sizeY === null || row.sizeZ === null
        ? null
        : { x: row.sizeX, y: row.sizeY, z: row.sizeZ },
    volumeMm3: row.volumeMm3,
    analysisError: row.analysisError,
  }
}

export async function createModel(
  db: Db,
  owner: User,
  meta: Partial<ModelMeta>,
  files: StoredModelFile[],
): Promise<number> {
  const first = files[0]
  const data = modelMetaSchema.parse({
    ...meta,
    title: meta.title?.trim() || (first ? titleFromFilename(first.originalName) : ''),
  })
  return db.transaction(async (tx) => {
    const [model] = await tx
      .insert(models)
      .values({ ...data, ownerId: owner.id })
      .returning({ id: models.id })
    if (!model) throw new Error('Modell wurde nicht angelegt')
    if (files.length) {
      await tx.insert(modelFiles).values(files.map((f, i) => ({ ...f, modelId: model.id, position: i })))
    }
    return model.id
  })
}

async function getModelRow(db: Db, id: number): Promise<ModelRow> {
  const [row] = await db.select().from(models).where(eq(models.id, id))
  if (!row) throw new NotFoundError('Modell nicht gefunden.')
  return row
}

export async function assertCanEditModel(db: Db, id: number, user: User): Promise<ModelRow> {
  const row = await getModelRow(db, id)
  if (!canEdit(user, row.ownerId)) {
    throw new ForbiddenError('Nur wer das Modell hochgeladen hat (oder ein Admin) darf es ändern.')
  }
  return row
}

export async function addFiles(db: Db, modelId: number, files: StoredModelFile[]): Promise<void> {
  if (!files.length) return
  const [row] = await db
    .select({ next: sql<number>`coalesce(max(${modelFiles.position}) + 1, 0)::int` })
    .from(modelFiles)
    .where(eq(modelFiles.modelId, modelId))
  const start = row?.next ?? 0
  await db.insert(modelFiles).values(files.map((f, i) => ({ ...f, modelId, position: start + i })))
  await db.update(models).set({ updatedAt: new Date() }).where(eq(models.id, modelId))
}

// Achtung: In Unterabfragen in select() schreibt Drizzle Spalten ohne Tabellennamen ("id" statt "models"."id").
// Deshalb stehen diese Unterabfragen als fester SQL-Text da (keine Benutzereingaben darin).
const summaryColumns = {
  model: models,
  owner: { id: users.id, displayName: users.displayName },
  meshCount: sql<number>`(select count(*)::int from model_files f where f.model_id = "models"."id" and f.kind = 'mesh')`,
  imageCount: sql<number>`(select count(*)::int from model_files f where f.model_id = "models"."id" and f.kind = 'image')`,
  firstImage: sql<
    number | null
  >`(select f.id from model_files f where f.model_id = "models"."id" and f.kind = 'image' order by f.position, f.id limit 1)`,
}

type SummaryRow = {
  model: ModelRow
  owner: { id: number; displayName: string }
  meshCount: number
  imageCount: number
  firstImage: number | null
}

function toSummary(r: SummaryRow): ModelSummary {
  return {
    id: r.model.id,
    title: r.model.title,
    faction: r.model.faction,
    category: r.model.category,
    scale: r.model.scale,
    tags: r.model.tags,
    owner: r.owner,
    meshCount: r.meshCount,
    imageCount: r.imageCount,
    previewUrl: thumbnailUrl(r.model) ?? (r.firstImage ? `/api/files/${r.firstImage}` : null),
    createdAt: r.model.createdAt.toISOString(),
    updatedAt: r.model.updatedAt.toISOString(),
  }
}

export async function listModels(db: Db, input: ModelListQuery): Promise<ModelList> {
  const q = modelListQuerySchema.parse(input)
  const conditions: SQL[] = []
  for (const term of (q.q ?? '').split(/\s+/).filter(Boolean)) {
    const like = `%${escapeLike(term)}%`
    const match = or(
      ilike(models.title, like),
      ilike(models.description, like),
      ilike(models.faction, like),
      ilike(models.category, like),
      ilike(users.displayName, like),
      sql`array_to_string(${models.tags}, ' ') ilike ${like}`,
      exists(
        db
          .select({ one: sql`1` })
          .from(modelFiles)
          .where(and(eq(modelFiles.modelId, models.id), ilike(modelFiles.originalName, like))),
      ),
    )
    if (match) conditions.push(match)
  }
  if (q.faction) conditions.push(q.faction === '(none)' ? isNull(models.faction) : eq(models.faction, q.faction))
  if (q.category) conditions.push(q.category === '(none)' ? isNull(models.category) : eq(models.category, q.category))
  if (q.owner) conditions.push(eq(models.ownerId, q.owner))
  const where = conditions.length ? and(...conditions) : undefined
  const order = {
    new: [desc(models.createdAt), desc(models.id)],
    old: [asc(models.createdAt), asc(models.id)],
    name: [asc(sql`lower(${models.title})`), asc(models.id)],
    updated: [desc(models.updatedAt), desc(models.id)],
  }[q.sort]

  const [count] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(models)
    .innerJoin(users, eq(users.id, models.ownerId))
    .where(where)
  const rows = await db
    .select(summaryColumns)
    .from(models)
    .innerJoin(users, eq(users.id, models.ownerId))
    .where(where)
    .orderBy(...order)
    .limit(q.limit)
    .offset(q.offset)
  return { total: count?.n ?? 0, items: rows.map(toSummary) }
}

export async function getModel(db: Db, id: number, viewer: User): Promise<ModelDetail> {
  const [row] = await db
    .select(summaryColumns)
    .from(models)
    .innerJoin(users, eq(users.id, models.ownerId))
    .where(eq(models.id, id))
  if (!row) throw new NotFoundError('Modell nicht gefunden.')
  const files = await db
    .select()
    .from(modelFiles)
    .where(eq(modelFiles.modelId, id))
    .orderBy(asc(modelFiles.kind), asc(modelFiles.position), asc(modelFiles.id))
  const volume = files.reduce((sum, f) => sum + (f.volumeMm3 ?? 0), 0)
  return {
    ...toSummary(row),
    description: row.model.description,
    files: files.map(toFile),
    totalVolumeMl: volume > 0 ? Math.round(volume / 100) / 10 : null,
    canEdit: canEdit(viewer, row.model.ownerId),
  }
}

export async function updateModel(db: Db, id: number, input: ModelUpdate, user: User): Promise<void> {
  await assertCanEditModel(db, id, user)
  const data = modelUpdateSchema.parse(input)
  if (Object.keys(data).length) await db.update(models).set(data).where(eq(models.id, id))
}

export async function deleteModel(db: Db, storage: FileStorage, id: number, user: User): Promise<void> {
  const row = await assertCanEditModel(db, id, user)
  const files = await db.select({ key: modelFiles.storageKey }).from(modelFiles).where(eq(modelFiles.modelId, id))
  await db.delete(models).where(eq(models.id, id)) // model_files werden mitgelöscht (on delete cascade)
  await Promise.all([
    ...files.map((f) => storage.delete(f.key)),
    row.thumbnailKey ? storage.delete(row.thumbnailKey) : null,
  ])
}

export async function getFileRow(db: Db, fileId: number): Promise<FileRow> {
  const [row] = await db.select().from(modelFiles).where(eq(modelFiles.id, fileId))
  if (!row) throw new NotFoundError('Datei nicht gefunden.')
  return row
}

export async function deleteModelFile(db: Db, storage: FileStorage, modelId: number, fileId: number, user: User) {
  await assertCanEditModel(db, modelId, user)
  const file = await getFileRow(db, fileId)
  if (file.modelId !== modelId) throw new NotFoundError('Datei nicht gefunden.')
  await db.delete(modelFiles).where(eq(modelFiles.id, fileId))
  await db.update(models).set({ updatedAt: new Date() }).where(eq(models.id, modelId))
  await storage.delete(file.storageKey)
}

export async function setThumbnail(db: Db, storage: FileStorage, id: number, key: string | null, user: User) {
  const row = await assertCanEditModel(db, id, user)
  await db.update(models).set({ thumbnailKey: key }).where(eq(models.id, id))
  if (row.thumbnailKey && row.thumbnailKey !== key) await storage.delete(row.thumbnailKey)
}

export async function getThumbnailKey(db: Db, id: number): Promise<string | null> {
  return (await getModelRow(db, id)).thumbnailKey
}

export async function modelFacets(db: Db): Promise<ModelFacets> {
  const facet = async (column: typeof models.faction | typeof models.category) => {
    const rows = await db
      .select({ value: column, count: sql<number>`count(*)::int` })
      .from(models)
      .where(sql`${column} is not null`)
      .groupBy(column)
      .orderBy(desc(sql`count(*)`), asc(column))
    return rows.map((r) => ({ value: r.value ?? '', count: r.count }))
  }
  const owners = await db
    .select({ id: users.id, displayName: users.displayName, count: sql<number>`count(*)::int` })
    .from(models)
    .innerJoin(users, eq(users.id, models.ownerId))
    .groupBy(users.id, users.displayName)
    .orderBy(desc(sql`count(*)`))
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(models)
  return {
    factions: await facet(models.faction),
    categories: await facet(models.category),
    owners,
    total: total?.n ?? 0,
  }
}

/** Für Tests und Aufräumen: alle Speicherschlüssel einer Liste von Modellen */
export async function storageKeysOf(db: Db, ids: number[]): Promise<string[]> {
  if (!ids.length) return []
  const rows = await db.select({ key: modelFiles.storageKey }).from(modelFiles).where(inArray(modelFiles.modelId, ids))
  return rows.map((r) => r.key)
}
