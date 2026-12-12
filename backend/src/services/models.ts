/**
 * Kits (in der Datenbank "models"): anlegen, auflisten, Details, ändern, löschen.
 * Die Dateien eines Kits sind Teile (catalog.ts); Annehmen von Uploads steht in intake.ts.
 */
import type {
  ModelDetail,
  ModelList,
  ModelListQuery,
  ModelMeta,
  ModelSummary,
  ModelUpdate,
  PartUpdate,
  User,
} from '@3dino/shared'
import {
  modelListQuerySchema,
  modelMetaSchema,
  modelUpdateSchema,
  partUpdateSchema,
  titleFromFilename,
} from '@3dino/shared'
import { eq, inArray, type SQL, sql } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { modelFiles, models } from '../db/schema.ts'
import { ForbiddenError, NotFoundError } from '../errors.ts'
import type { FileStorage } from '../storage/types.ts'
import { catalogFacets, kitWhere, partsWhere, renderUrl } from './catalog.ts'
import type { StoredModelFile } from './intake.ts'
import { finalizeModel } from './processing.ts'
import { cleanTitle, detectPart, detectSupport, KIT_SIDE, NO_PRINT, splitPath } from './tags.ts'

export { type StoredModelFile, storeModelFile, storeUpload } from './intake.ts'

export const FORMAT_CONTENT_TYPES: Record<string, string> = {
  stl: 'model/stl',
  obj: 'model/obj',
  '3mf': 'model/3mf',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
}

type ModelRow = typeof models.$inferSelect

function canEdit(user: User, ownerId: number): boolean {
  return user.role === 'admin' || user.id === ownerId
}

export async function createModel(
  db: Db,
  owner: User,
  meta: Partial<ModelMeta> & { folder?: string | null; source?: string | null },
  files: StoredModelFile[],
): Promise<number> {
  const first = files.find((f) => f.kind !== 'image') ?? files[0]
  const data = modelMetaSchema.parse({
    ...meta,
    title: meta.title?.trim() || (first ? titleFromFilename(first.originalName.split('/').pop() ?? '') : ''),
  })
  return db.transaction(async (tx) => {
    const [model] = await tx
      .insert(models)
      .values({ ...data, ownerId: owner.id, folder: meta.folder ?? 'Hochgeladen', source: meta.source ?? null })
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

/** Spalten einer Kit-Kachel; $u = angemeldeter Benutzer */
function kitSelect(userId: number): SQL {
  return sql`select m.*, u.display_name as owner_name,
    (select count(*) from model_files f where f.model_id = m.id and f.kind = 'mesh')::int as mesh_count,
    (select count(*) from model_files f where f.model_id = m.id and f.kind = 'image')::int as image_count,
    (select count(*) from model_files f where f.model_id = m.id and f.kind = 'slicer')::int as slicer_count,
    (select count(*) from model_files f where f.model_id = m.id and f.render_state = 'pending')::int as pending_count,
    (select coalesce(sum(f.size_bytes), 0) from model_files f where f.model_id = m.id)::float8 as size_bytes,
    (select count(*) from model_files f join marks mk on mk.file_sha = f.sha256 and mk.user_id = ${userId}
      where f.model_id = m.id and mk.printed)::int as printed_count,
    (select count(*) from model_files f join marks mk on mk.file_sha = f.sha256 and mk.user_id = ${userId}
      where f.model_id = m.id and mk.favourite)::int as favourite_count,
    (select f.sha256 from model_files f where f.model_id = m.id and f.render_state = 'done'
      and (f.tags is null or f.tags not ilike '%do not print%')
      order by coalesce(f.part, '') = 'Base', f.volume_mm3 desc nulls last, f.id limit 1) as cover_sha,
    (select f.id from model_files f where f.model_id = m.id and f.kind = 'image' order by f.position, f.id limit 1) as first_image
  from models m join users u on u.id = m.owner_id`
}

type KitRow = Record<string, unknown> & { id: number; owner_id: number; title: string; tags: string[] | null }

function thumbnailUrl(id: number, key: unknown): string | null {
  if (!key) return null
  const version = String(key).split('/').pop()?.split('.')[0] ?? ''
  return `/api/models/${id}/thumbnail?v=${version}`
}

const s = (v: unknown) => (v === null || v === undefined ? null : String(v))
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())

function toSummary(r: KitRow): ModelSummary {
  return {
    id: r.id,
    title: r.title,
    faction: s(r.faction),
    category: s(r.category),
    scale: s(r.scale),
    tags: r.tags ?? [],
    unit: s(r.unit),
    utype: s(r.utype),
    era: s(r.era),
    armour: s(r.armour),
    folder: s(r.folder),
    source: s(r.source),
    owner: { id: r.owner_id, displayName: String(r.owner_name) },
    meshCount: Number(r.mesh_count),
    imageCount: Number(r.image_count),
    slicerCount: Number(r.slicer_count),
    printedCount: Number(r.printed_count),
    favouriteCount: Number(r.favourite_count),
    pendingCount: Number(r.pending_count),
    sizeBytes: Number(r.size_bytes),
    previewUrl:
      thumbnailUrl(r.id, r.thumbnail_key) ??
      (r.cover_sha ? renderUrl(String(r.cover_sha), 'thumb.png') : null) ??
      (r.first_image ? `/api/files/${r.first_image}` : null),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  }
}

const KIT_SORTS: Record<string, SQL> = {
  new: sql`m.created_at desc, m.id desc`,
  old: sql`m.created_at, m.id`,
  name: sql`lower(m.title), m.id`,
  updated: sql`m.updated_at desc, m.id desc`,
  parts: sql`(select count(*) from model_files f where f.model_id = m.id) desc, m.id`,
  size: sql`(select coalesce(sum(f.size_bytes), 0) from model_files f where f.model_id = m.id) desc, m.id`,
}

export async function listModels(db: Db, input: ModelListQuery, viewer: User): Promise<ModelList> {
  const q = modelListQuerySchema.parse(input)
  const where = kitWhere(q, viewer.id)
  const count = await db.execute<{ n: number }>(sql`select count(*)::int as n from models m where ${where}`)
  const rows = await db.execute<KitRow>(
    sql`${kitSelect(viewer.id)} where ${where} order by ${KIT_SORTS[q.sort] ?? KIT_SORTS.new} limit ${q.limit} offset ${q.offset}`,
  )
  return { total: count.rows[0]?.n ?? 0, items: rows.rows.map(toSummary) }
}

/** Kit-Lückenprüfung (Port von hobby.kit_check): Köpfe/Arme ohne Körper, fehlende linke/rechte Gegenstücke */
export function kitGaps(
  kit: { utype: string | null; category: string | null },
  files: { originalName: string; part: string | null; kind: string }[],
): string[] {
  const meshes = files.filter((f) => f.kind === 'mesh')
  if (meshes.length < 5) return []
  const count = (p: string) => meshes.filter((f) => f.part === p).length
  const notes: string[] = []
  const bitsCategory = /bits|köpfe|heads|schulter|shoulder|base|gelände|terrain|zubehör/i.test(kit.category ?? '')
  if (kit.utype !== 'Bits' && !bitsCategory) {
    const whole = count('Full model') + count('Torso')
    if (count('Head') && !whole) notes.push(`${count('Head')} Köpfe, aber kein Körper in diesem Kit`)
    if (count('Arm') && !whole) notes.push(`${count('Arm')} Arme, aber kein Körper in diesem Kit`)
  }
  const groups = new Map<string, Map<'L' | 'R', string>>()
  for (const f of meshes) {
    if (!['Arm', 'Hand', 'Legs', 'Shoulder pad', 'Wings'].includes(f.part ?? '')) continue
    const base = (f.originalName.split('/').pop() ?? '').toLowerCase()
    const low = base
      .replace(/\.[a-z0-9]+$/, '')
      .replace(/[_-]/g, ' ')
      .trim()
    const m = KIT_SIDE.exec(low)
    if (!m) continue
    const side = (m[1] ?? m[2] ?? '').startsWith('l') ? 'L' : 'R'
    const key = low.replace(KIT_SIDE, '#')
    const g = groups.get(key) ?? new Map()
    g.set(side, f.originalName.split('/').pop() ?? f.originalName)
    groups.set(key, g)
  }
  const pairs = [...groups.values()].filter((g) => g.size === 2).length
  if (pairs >= 2) {
    // links/rechts nur ernst nehmen, wenn das Kit diese Benennung wirklich benutzt
    for (const g of groups.values()) {
      if (g.size !== 1) continue
      const [[side, name]] = [...g.entries()] as [['L' | 'R', string]]
      notes.push(`${name} hat keine ${side === 'L' ? 'rechte' : 'linke'} Version`)
    }
  }
  return notes.slice(0, 10)
}

export async function getModel(db: Db, id: number, viewer: User): Promise<ModelDetail> {
  const rows = await db.execute<KitRow>(sql`${kitSelect(viewer.id)} where m.id = ${id}`)
  const row = rows.rows[0]
  if (!row) throw new NotFoundError('Modell nicht gefunden.')
  const files = await partsWhere(db, viewer.id, sql`f.model_id = ${id}`, sql`f.kind, f.dir, f.position, f.id`, 5000)
  const volume = files.reduce((sum, f) => sum + (f.volumeMm3 ?? 0), 0)
  // andere Kits mit genau denselben Dateien (gleicher Inhalt, z. B. zweimal hochgeladen)
  const copies = await db.execute<{ id: number; title: string }>(sql`
    with mine as (select array_agg(sha256 order by sha256) as s from model_files where model_id = ${id} and kind <> 'image')
    select m.id, m.title from models m where m.id <> ${id}
      and exists(select 1 from model_files f where f.model_id = m.id and f.sha256 = (select min(sha256) from model_files where model_id = ${id}))
      and (select array_agg(sha256 order by sha256) from model_files where model_id = m.id and kind <> 'image') = (select s from mine)
    limit 10`)
  return {
    ...toSummary(row),
    description: s(row.description),
    files,
    totalVolumeMl: volume > 0 ? Math.round(volume / 100) / 10 : null,
    canEdit: canEdit(viewer, row.owner_id),
    gaps: kitGaps({ utype: s(row.utype), category: s(row.category) }, files),
    copies: copies.rows,
  }
}

export async function updateModel(db: Db, id: number, input: ModelUpdate, user: User): Promise<void> {
  await assertCanEditModel(db, id, user)
  const data = modelUpdateSchema.parse(input)
  if (Object.keys(data).length) await db.update(models).set(data).where(eq(models.id, id))
}

/** Löscht Speicherdateien, die keine Datei-Zeile mehr braucht (gleicher Inhalt kann mehrfach vorkommen) */
export async function deleteUnusedRenders(db: Db, storage: FileStorage, shas: string[]): Promise<void> {
  for (const sha of new Set(shas)) {
    const [still] = await db.select({ id: modelFiles.id }).from(modelFiles).where(eq(modelFiles.sha256, sha)).limit(1)
    if (!still) await storage.deletePrefix(`renders/${sha}/`)
  }
}

export async function deleteModel(db: Db, storage: FileStorage, id: number, user: User): Promise<void> {
  const row = await assertCanEditModel(db, id, user)
  const files = await db
    .select({ key: modelFiles.storageKey, sha: modelFiles.sha256 })
    .from(modelFiles)
    .where(eq(modelFiles.modelId, id))
  await db.delete(models).where(eq(models.id, id)) // model_files werden mitgelöscht (on delete cascade)
  await Promise.all([
    ...files.map((f) => storage.delete(f.key)),
    row.thumbnailKey ? storage.delete(row.thumbnailKey) : null,
  ])
  await deleteUnusedRenders(
    db,
    storage,
    files.map((f) => f.sha),
  )
}

export async function getFileRow(db: Db, fileId: number) {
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
  await deleteUnusedRenders(db, storage, [file.sha256])
}

export async function setThumbnail(db: Db, storage: FileStorage, id: number, key: string | null, user: User) {
  const row = await assertCanEditModel(db, id, user)
  await db.update(models).set({ thumbnailKey: key }).where(eq(models.id, id))
  if (row.thumbnailKey && row.thumbnailKey !== key) await storage.delete(row.thumbnailKey)
}

export async function getThumbnailKey(db: Db, id: number): Promise<string | null> {
  return (await getModelRow(db, id)).thumbnailKey
}

export async function modelFacets(db: Db, viewer: User) {
  const facet = async (column: 'faction' | 'category') => {
    const rows = await db.execute<{ value: string; count: number }>(
      sql`select ${sql.raw(column)} as value, count(*)::int as count from models where ${sql.raw(column)} is not null
        group by 1 order by 2 desc, 1`,
    )
    return rows.rows
  }
  const owners = await db.execute<{ id: number; displayName: string; count: number }>(
    sql`select u.id, u.display_name as "displayName", count(*)::int as count from models m join users u on u.id = m.owner_id
      group by u.id, u.display_name order by 3 desc`,
  )
  const [total] = await db.select({ n: sql<number>`count(*)::int` }).from(models)
  return {
    factions: await facet('faction'),
    categories: await facet('category'),
    owners: owners.rows,
    total: total?.n ?? 0,
    ...(await catalogFacets(db, viewer.id)),
  }
}

/** Für Tests und Aufräumen: alle Speicherschlüssel einer Liste von Modellen */
export async function storageKeysOf(db: Db, ids: number[]): Promise<string[]> {
  if (!ids.length) return []
  const rows = await db.select({ key: modelFiles.storageKey }).from(modelFiles).where(inArray(modelFiles.modelId, ids))
  return rows.map((r) => r.key)
}

/**
 * Teil bearbeiten (Titel, Teiletyp, Supports, Tags, geprüft). Danach gilt es als von Hand bearbeitet:
 * Die automatische Erkennung fasst es nicht mehr an. Gilt für alle Dateien mit demselben Inhalt.
 */
export async function updatePart(db: Db, fileId: number, input: PartUpdate, user: User): Promise<void> {
  const file = await getFileRow(db, fileId)
  await assertCanEditModel(db, file.modelId, user)
  const data = partUpdateSchema.parse(input)
  const onlyChecked = Object.keys(data).every((k) => k === 'checked')
  if (!Object.keys(data).length) return
  await db
    .update(modelFiles)
    .set({ ...data, ...(onlyChecked ? {} : { userEdited: true }) })
    .where(eq(modelFiles.id, fileId))
}

/** Teil zurück auf automatische Erkennung setzen */
export async function resetPart(db: Db, fileId: number, user: User): Promise<void> {
  const file = await getFileRow(db, fileId)
  await assertCanEditModel(db, file.modelId, user)
  const { name, dir } = splitPath(file.originalName)
  const isPrint = file.kind !== 'image'
  await db
    .update(modelFiles)
    .set({
      userEdited: false,
      title: cleanTitle(name).slice(0, 200),
      part: isPrint ? detectPart(name, dir) : null,
      support: isPrint ? detectSupport(name, dir) : null,
      tags: isPrint && NO_PRINT.test(name) ? 'do not print' : null,
    })
    .where(eq(modelFiles.id, fileId))
  await finalizeModel(db, file.modelId)
}
