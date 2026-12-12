/**
 * Die persönliche Hobby-Seite (Port von app/collection.py und app/hobby.py der Desktop-App).
 * Alles hängt am Inhalt einer Datei (sha256), nicht an der Zeilen-ID: Markierungen, Log und Fotos bleiben erhalten,
 * auch wenn ein Kit gelöscht und neu hochgeladen wird.
 */
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type {
  ArmyRow,
  FlagEntry,
  FlagInput,
  ListDetail,
  ListSave,
  ListSummary,
  LogInput,
  Mark,
  MarkInput,
  Photo,
  PrintLogEntry,
  Recipe,
  RecipeInput,
  Roster,
  RosterInput,
  RosterUnit,
  User,
  Wanted,
} from '@3dino/shared'
import { listSaveSchema, logInputSchema, markInputSchema, recipeSchema, rosterSchema } from '@3dino/shared'
import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import {
  flags,
  lists,
  marks,
  modelFiles,
  models,
  photos,
  printListItems,
  printLog,
  recipeLinks,
  recipes,
  rosters,
  scaleFixes,
  userSettings,
  wanted,
} from '../db/schema.ts'
import { BadRequestError, ForbiddenError, NotFoundError } from '../errors.ts'
import { detectImage } from '../storage/filetypes.ts'
import type { FileStorage } from '../storage/types.ts'
import { partsByIds, renderUrl } from './catalog.ts'
import { escapeLike } from './search.ts'

// ── Hilfen: Datei-ID <-> Inhalt ────────────────────────────────────────────

export async function fileById(db: Db, id: number) {
  const [row] = await db
    .select({
      id: modelFiles.id,
      sha: modelFiles.sha256,
      name: modelFiles.originalName,
      modelId: modelFiles.modelId,
      modelTitle: models.title,
      faction: models.faction,
    })
    .from(modelFiles)
    .innerJoin(models, eq(models.id, modelFiles.modelId))
    .where(eq(modelFiles.id, id))
  if (!row) throw new NotFoundError('Datei nicht gefunden.')
  return row
}

/** Erste Datei mit diesem Inhalt (Kopien zuletzt) */
export async function idsForShas(db: Db, shas: string[]): Promise<Map<string, number>> {
  if (!shas.length) return new Map()
  const rows = await db
    .select({ sha: modelFiles.sha256, id: sql<number>`min(${modelFiles.id})::int` })
    .from(modelFiles)
    .where(inArray(modelFiles.sha256, [...new Set(shas)]))
    .groupBy(modelFiles.sha256)
  return new Map(rows.map((r) => [r.sha, r.id]))
}

const today = () => new Date().toISOString().slice(0, 10)

// ── Markierungen ───────────────────────────────────────────────────────────

/**
 * Regeln wie in der Desktop-App: Menge 0 = nicht gedruckt, bemalt heißt gedruckt, gedruckt ohne Menge = 1,
 * "gedruckt" wegnehmen löscht Menge und bemalt. Ohne jede Angabe wird die Markierung gelöscht.
 */
export function applyMarkRules(current: Mark | null, input: Omit<MarkInput, 'fileId'>): Mark {
  const m: Mark = current ? { ...current } : { favourite: false, printed: false, painted: false, qty: 0, note: null }
  if (input.favourite !== undefined) m.favourite = input.favourite
  if (input.printed !== undefined) m.printed = input.printed
  if (input.painted !== undefined) m.painted = input.painted
  if (input.note !== undefined) m.note = input.note?.trim().slice(0, 500) || null
  if (input.qty !== undefined) {
    m.qty = Math.max(0, Math.min(9999, input.qty))
    m.printed = m.qty > 0
  }
  // "nicht gedruckt" (auch Menge 0) nimmt auch "bemalt" weg
  if (input.printed === false || input.qty === 0) {
    m.qty = 0
    m.painted = false
  }
  if (m.painted) m.printed = true
  if (!m.printed) {
    m.painted = false
    m.qty = 0
  } else if (!m.qty) m.qty = 1
  return m
}

export async function getMark(db: Db, userId: number, sha: string): Promise<Mark | null> {
  const [row] = await db
    .select({
      favourite: marks.favourite,
      printed: marks.printed,
      painted: marks.painted,
      qty: marks.qty,
      note: marks.note,
    })
    .from(marks)
    .where(and(eq(marks.userId, userId), eq(marks.fileSha, sha)))
  return row ?? null
}

export async function setMark(db: Db, user: User, input: MarkInput): Promise<Mark | null> {
  const data = markInputSchema.parse(input)
  const file = await fileById(db, data.fileId)
  const m = applyMarkRules(await getMark(db, user.id, file.sha), data)
  if (m.favourite || m.printed || m.painted || m.note) {
    await db
      .insert(marks)
      .values({ userId: user.id, fileSha: file.sha, ...m })
      .onConflictDoUpdate({ target: [marks.userId, marks.fileSha], set: { ...m, updatedAt: new Date() } })
    return m
  }
  await db.delete(marks).where(and(eq(marks.userId, user.id), eq(marks.fileSha, file.sha)))
  return null
}

// ── Druckliste ─────────────────────────────────────────────────────────────

export async function printList(db: Db, user: User) {
  const rows = await db
    .select({ id: printListItems.fileId })
    .from(printListItems)
    .where(eq(printListItems.userId, user.id))
    .orderBy(printListItems.addedAt, printListItems.fileId)
  return partsByIds(
    db,
    user.id,
    rows.map((r) => r.id),
  )
}

export async function addToPrintList(db: Db, user: User, fileIds: number[]): Promise<number> {
  const existing = await db.select({ id: modelFiles.id }).from(modelFiles).where(inArray(modelFiles.id, fileIds))
  if (!existing.length) return 0
  const res = await db
    .insert(printListItems)
    .values(existing.map((f) => ({ userId: user.id, fileId: f.id })))
    .onConflictDoNothing()
    .returning({ id: printListItems.fileId })
  return res.length
}

export async function removeFromPrintList(db: Db, user: User, fileIds: number[] | 'all'): Promise<void> {
  await db
    .delete(printListItems)
    .where(
      fileIds === 'all'
        ? eq(printListItems.userId, user.id)
        : and(eq(printListItems.userId, user.id), inArray(printListItems.fileId, fileIds)),
    )
}

// ── Listen (Auswahl, Kitbash, Squad) ───────────────────────────────────────

type StoredList = { items: ({ fileSha: string } & Record<string, unknown>)[]; extra: Record<string, unknown> | null }

function listThumb(id: number, key: string | null, updated: Date) {
  return key ? `/api/lists/${id}/thumbnail?v=${updated.getTime()}` : null
}

export async function myLists(db: Db, user: User): Promise<ListSummary[]> {
  const rows = await db.select().from(lists).where(eq(lists.userId, user.id)).orderBy(desc(lists.updatedAt))
  return rows.map((r) => {
    const d = r.data as StoredList
    const first = d.items.find((i) => typeof i.fileSha === 'string')?.fileSha
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      count: d.items.length,
      thumbUrl: listThumb(r.id, r.thumbnailKey, r.updatedAt),
      firstThumbUrl: first ? renderUrl(first, 'thumb.png') : null,
      updatedAt: r.updatedAt.toISOString(),
    }
  })
}

async function ownList(db: Db, user: User, id: number) {
  const [row] = await db.select().from(lists).where(eq(lists.id, id))
  if (!row || row.userId !== user.id) throw new NotFoundError('Liste nicht gefunden.')
  return row
}

export async function getList(db: Db, user: User, id: number): Promise<ListDetail> {
  const row = await ownList(db, user, id)
  const d = row.data as StoredList
  const ids = await idsForShas(
    db,
    d.items.map((i) => i.fileSha),
  )
  const parts = new Map((await partsByIds(db, user.id, [...new Set(ids.values())])).map((p) => [p.id, p]))
  const items: ListDetail['items'] = []
  let missing = 0
  for (const { fileSha, ...rest } of d.items) {
    const part = parts.get(ids.get(fileSha) ?? -1)
    if (!part) missing++
    else items.push({ ...rest, fileId: part.id, part })
  }
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    count: d.items.length,
    thumbUrl: listThumb(row.id, row.thumbnailKey, row.updatedAt),
    firstThumbUrl: d.items[0] ? renderUrl(d.items[0].fileSha, 'thumb.png') : null,
    updatedAt: row.updatedAt.toISOString(),
    items,
    missing,
    extra: d.extra,
  }
}

export async function saveList(db: Db, storage: FileStorage, user: User, input: ListSave): Promise<number> {
  const data = listSaveSchema.parse(input)
  const fileIds = [...new Set(data.items.map((i) => i.fileId))]
  const shas = new Map<number, string>()
  if (fileIds.length) {
    const rows = await db
      .select({ id: modelFiles.id, sha: modelFiles.sha256 })
      .from(modelFiles)
      .where(inArray(modelFiles.id, fileIds))
    for (const r of rows) shas.set(r.id, r.sha)
  }
  const items = data.items
    .filter((i) => shas.has(i.fileId))
    .map(({ fileId, ...rest }) => ({ ...rest, fileSha: shas.get(fileId) as string }))
  const stored: StoredList = { items, extra: (data.extra as Record<string, unknown> | null | undefined) ?? null }
  let id = data.id
  if (id) {
    const res = await db
      .update(lists)
      .set({ name: data.name, data: stored, updatedAt: new Date() })
      .where(and(eq(lists.id, id), eq(lists.userId, user.id), eq(lists.kind, data.kind)))
      .returning({ id: lists.id })
    if (!res.length) id = undefined // gelöscht oder fremd: als neue Liste speichern
  }
  if (!id) {
    const [row] = await db
      .insert(lists)
      .values({ userId: user.id, name: data.name, kind: data.kind, data: stored })
      .returning({ id: lists.id })
    id = row?.id
  }
  if (!id) throw new Error('Liste wurde nicht gespeichert')
  if (data.thumbnail) {
    const png = Buffer.from(data.thumbnail.split(',', 2)[1] ?? '', 'base64')
    if (detectImage(png)?.format !== 'png') throw new BadRequestError('Vorschaubild muss ein PNG sein.')
    const key = `lists/${id}.png`
    await storage.save(key, Readable.from([png]), 4 * 1024 * 1024)
    await db.update(lists).set({ thumbnailKey: key }).where(eq(lists.id, id))
  }
  return id
}

export async function renameList(db: Db, user: User, id: number, name: string): Promise<void> {
  await ownList(db, user, id)
  await db
    .update(lists)
    .set({ name: name.trim().slice(0, 90) || 'Ohne Namen', updatedAt: new Date() })
    .where(eq(lists.id, id))
}

export async function deleteList(db: Db, storage: FileStorage, user: User, id: number): Promise<void> {
  const row = await ownList(db, user, id)
  await db.delete(lists).where(eq(lists.id, id))
  if (row.thumbnailKey) await storage.delete(row.thumbnailKey)
}

export async function listThumbnailKey(db: Db, user: User, id: number): Promise<string> {
  const row = await ownList(db, user, id)
  if (!row.thumbnailKey) throw new NotFoundError('Diese Liste hat kein Vorschaubild.')
  return row.thumbnailKey
}

// ── Druck-Log ──────────────────────────────────────────────────────────────

function toLog(r: typeof printLog.$inferSelect, ids: Map<string, number>): PrintLogEntry {
  return {
    id: r.id,
    fileSha: r.fileSha,
    fileId: ids.get(r.fileSha) ?? null,
    fileName: r.fileName,
    modelTitle: r.modelTitle,
    date: r.date,
    result: r.result,
    resin: r.resin,
    settings: r.settings,
    note: r.note,
    fixed: r.fixed,
  }
}

/** Ein Druck: bei "ok" wird die Datei als gedruckt markiert und offene Fehldrucke gelten als erledigt */
export async function addLog(db: Db, user: User, input: LogInput): Promise<number> {
  const data = logInputSchema.parse(input)
  let n = 0
  for (const fileId of data.fileIds) {
    const f = await fileById(db, fileId)
    await db.insert(printLog).values({
      userId: user.id,
      fileSha: f.sha,
      fileName: f.name.split('/').pop() ?? f.name,
      modelTitle: f.modelTitle,
      date: data.date ?? today(),
      result: data.result,
      resin: data.resin,
      settings: data.settings,
      note: data.note,
    })
    if (data.result === 'ok') {
      const cur = await getMark(db, user.id, f.sha)
      if (!cur?.printed) await setMark(db, user, { fileId, printed: true })
      await db
        .update(printLog)
        .set({ fixed: true })
        .where(and(eq(printLog.userId, user.id), eq(printLog.fileSha, f.sha), eq(printLog.result, 'failed')))
    }
    n++
  }
  return n
}

export async function getLog(
  db: Db,
  user: User,
  opts: { open?: boolean; sha?: string; limit?: number },
): Promise<PrintLogEntry[]> {
  const conds = [eq(printLog.userId, user.id)]
  if (opts.open) conds.push(eq(printLog.result, 'failed'), eq(printLog.fixed, false))
  if (opts.sha) conds.push(eq(printLog.fileSha, opts.sha))
  const rows = await db
    .select()
    .from(printLog)
    .where(and(...conds))
    .orderBy(desc(printLog.date), desc(printLog.id))
    .limit(opts.limit ?? 500)
  const ids = await idsForShas(
    db,
    rows.map((r) => r.fileSha),
  )
  return rows.map((r) => toLog(r, ids))
}

export async function setLogFixed(db: Db, user: User, id: number): Promise<void> {
  await db
    .update(printLog)
    .set({ fixed: true })
    .where(and(eq(printLog.id, id), eq(printLog.userId, user.id)))
}

export async function deleteLog(db: Db, user: User, id: number): Promise<void> {
  await db.delete(printLog).where(and(eq(printLog.id, id), eq(printLog.userId, user.id)))
}

// ── Fotos (vom bemalten Modell) ────────────────────────────────────────────

export const PHOTO_MAX = 8 * 1024 * 1024

export async function addPhoto(
  db: Db,
  storage: FileStorage,
  user: User,
  fileId: number,
  body: Buffer,
): Promise<number> {
  const f = await fileById(db, fileId)
  const img = detectImage(body)
  if (!img) throw new BadRequestError('Foto muss ein JPEG, PNG oder WebP sein.', 'UNSUPPORTED_FILE')
  const key = `photos/${randomUUID()}.${img.format}`
  await storage.save(key, Readable.from([body]), PHOTO_MAX)
  const [row] = await db
    .insert(photos)
    .values({ userId: user.id, fileSha: f.sha, storageKey: key })
    .returning({ id: photos.id })
  return row?.id ?? 0
}

export async function getPhotoRow(db: Db, id: number) {
  const [row] = await db.select().from(photos).where(eq(photos.id, id))
  if (!row) throw new NotFoundError('Foto nicht gefunden.')
  return row
}

export async function deletePhoto(db: Db, storage: FileStorage, user: User, id: number): Promise<void> {
  const row = await getPhotoRow(db, id)
  if (row.userId !== user.id && user.role !== 'admin')
    throw new ForbiddenError('Nur eigene Fotos können gelöscht werden.')
  await db.delete(photos).where(eq(photos.id, id))
  await storage.delete(row.storageKey)
}

/** Galerie: alle Fotos der Gruppe, oder nur die einer Datei */
export async function gallery(db: Db, viewer: User, opts: { sha?: string; mine?: boolean } = {}): Promise<Photo[]> {
  const conds = []
  if (opts.sha) conds.push(sql`p.file_sha = ${opts.sha}`)
  if (opts.mine) conds.push(sql`p.user_id = ${viewer.id}`)
  const rows = await db.execute<{
    id: number
    file_sha: string
    user_id: number
    display_name: string
    created_at: Date
    file_id: number | null
  }>(sql`
    select p.id, p.file_sha, p.user_id, u.display_name, p.created_at,
      (select min(f.id) from model_files f where f.sha256 = p.file_sha) as file_id
    from photos p join users u on u.id = p.user_id
    ${conds.length ? sql`where ${sql.join(conds, sql` and `)}` : sql``}
    order by p.id desc limit 300`)
  return rows.rows.map((r) => ({
    id: r.id,
    url: `/api/photos/${r.id}`,
    fileSha: r.file_sha,
    fileId: r.file_id,
    owner: { id: r.user_id, displayName: r.display_name },
    createdAt: new Date(r.created_at).toISOString(),
    canDelete: r.user_id === viewer.id || viewer.role === 'admin',
  }))
}

// ── Farbrezepte ────────────────────────────────────────────────────────────

export async function myRecipes(db: Db, user: User): Promise<Recipe[]> {
  const rows = await db.execute<Record<string, unknown> & { id: number; name: string }>(sql`
    select r.*, (select count(*) from recipe_links l where l.recipe_id = r.id)::int as models
    from recipes r where r.user_id = ${user.id} order by lower(r.name)`)
  return rows.rows.map((r) => ({
    id: r.id,
    name: r.name,
    faction: (r.faction as string | null) ?? null,
    paints: String(r.paints ?? ''),
    steps: String(r.steps ?? ''),
    models: Number(r.models),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  }))
}

export async function saveRecipe(db: Db, user: User, input: RecipeInput, id?: number): Promise<number> {
  const data = recipeSchema.parse(input)
  if (id) {
    const res = await db
      .update(recipes)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(recipes.id, id), eq(recipes.userId, user.id)))
      .returning({ id: recipes.id })
    if (!res.length) throw new NotFoundError('Rezept nicht gefunden.')
    return id
  }
  const [row] = await db
    .insert(recipes)
    .values({ ...data, userId: user.id })
    .returning({ id: recipes.id })
  return row?.id ?? 0
}

export async function deleteRecipe(db: Db, user: User, id: number): Promise<void> {
  // recipe_links werden über den Fremdschlüssel mitgelöscht
  await db.delete(recipes).where(and(eq(recipes.id, id), eq(recipes.userId, user.id)))
}

export async function linkRecipe(db: Db, user: User, fileId: number, recipeId: number | null): Promise<void> {
  const f = await fileById(db, fileId)
  await db.delete(recipeLinks).where(and(eq(recipeLinks.userId, user.id), eq(recipeLinks.fileSha, f.sha)))
  if (recipeId) {
    const [r] = await db
      .select({ id: recipes.id })
      .from(recipes)
      .where(and(eq(recipes.id, recipeId), eq(recipes.userId, user.id)))
    if (!r) throw new NotFoundError('Rezept nicht gefunden.')
    await db.insert(recipeLinks).values({ userId: user.id, fileSha: f.sha, recipeId })
  }
}

export async function recipeInfo(db: Db, user: User, sha: string, faction: string | null) {
  const [linked] = await db
    .select({ id: recipeLinks.recipeId })
    .from(recipeLinks)
    .where(and(eq(recipeLinks.userId, user.id), eq(recipeLinks.fileSha, sha)))
  const all = await db
    .select({ id: recipes.id, name: recipes.name, faction: recipes.faction })
    .from(recipes)
    .where(eq(recipes.userId, user.id))
    .orderBy(recipes.name)
  return {
    linked: linked?.id ?? null,
    faction: faction ? all.filter((r) => r.faction === faction).map(({ id, name }) => ({ id, name })) : [],
    all: all.map(({ id, name }) => ({ id, name })),
  }
}

// ── Armeelisten ────────────────────────────────────────────────────────────

/** Wie viele Kits passen zum Einheitennamen, wie viele Figuren habe ich gedruckt und bemalt */
async function unitStatus(
  db: Db,
  userId: number,
  name: string,
): Promise<Pick<RosterUnit, 'kits' | 'have' | 'painted'>> {
  const words = name.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return { kits: 0, have: 0, painted: 0 }
  const text = sql`concat_ws(' ', m.title, m.description, m.faction, m.category, m.unit, m.utype, m.armour, m.source, array_to_string(m.tags, ' '))`
  const match = sql.join(
    words.map((w) => sql`${text} ilike ${`%${escapeLike(w)}%`}`),
    sql` and `,
  )
  const r = await db.execute<{ kits: number; have: number; painted: number }>(sql`select
    (select count(*) from models m where ${match})::int as kits,
    (select coalesce(sum(mk.qty), 0) from marks mk join model_files f on f.sha256 = mk.file_sha join models m on m.id = f.model_id
      where mk.user_id = ${userId} and f.part in ('Full model', 'Torso')
      and not exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id) and ${match})::int as have,
    (select coalesce(sum(mk.qty) filter (where mk.painted), 0) from marks mk join model_files f on f.sha256 = mk.file_sha
      join models m on m.id = f.model_id
      where mk.user_id = ${userId} and f.part in ('Full model', 'Torso')
      and not exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id) and ${match})::int as painted`)
  return r.rows[0] ?? { kits: 0, have: 0, painted: 0 }
}

export async function myRosters(db: Db, user: User): Promise<Roster[]> {
  const rows = await db.select().from(rosters).where(eq(rosters.userId, user.id)).orderBy(rosters.name)
  const out: Roster[] = []
  for (const r of rows) {
    const units = r.units as Omit<RosterUnit, 'kits' | 'have' | 'painted'>[]
    out.push({
      id: r.id,
      name: r.name,
      faction: r.faction,
      units: await Promise.all(units.map(async (u) => ({ ...u, ...(await unitStatus(db, user.id, u.name)) }))),
    })
  }
  return out
}

export async function saveRoster(db: Db, user: User, input: RosterInput, id?: number): Promise<number> {
  const data = rosterSchema.parse(input)
  if (id) {
    const res = await db
      .update(rosters)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(rosters.id, id), eq(rosters.userId, user.id)))
      .returning({ id: rosters.id })
    if (!res.length) throw new NotFoundError('Armeeliste nicht gefunden.')
    return id
  }
  const [row] = await db
    .insert(rosters)
    .values({ ...data, userId: user.id })
    .returning({ id: rosters.id })
  return row?.id ?? 0
}

export async function deleteRoster(db: Db, user: User, id: number): Promise<void> {
  await db.delete(rosters).where(and(eq(rosters.id, id), eq(rosters.userId, user.id)))
}

// ── Gesucht ────────────────────────────────────────────────────────────────

async function maxModelId(db: Db): Promise<number> {
  const [r] = await db.select({ n: sql<number>`coalesce(max(${models.id}), 0)::int` }).from(models)
  return r?.n ?? 0
}

export async function myWanted(db: Db, user: User): Promise<Wanted[]> {
  const seen = Number((await getSetting(db, user, 'wanted:seen')) ?? 0)
  const rows = await db.select().from(wanted).where(eq(wanted.userId, user.id)).orderBy(desc(wanted.id))
  const out: Wanted[] = []
  for (const w of rows) {
    const words = w.name.toLowerCase().split(/\s+/).filter(Boolean)
    const text = sql`concat_ws(' ', m.title, m.description, m.faction, m.category, m.unit, m.source, array_to_string(m.tags, ' '))`
    const match = words.length
      ? sql.join(
          words.map((x) => sql`${text} ilike ${`%${escapeLike(x)}%`}`),
          sql` and `,
        )
      : sql`false`
    const kits = await db.execute<{
      id: number
      title: string
      cover: string | null
      thumbnail_key: string | null
    }>(sql`
      select m.id, m.title, m.thumbnail_key,
        (select f.sha256 from model_files f where f.model_id = m.id and f.render_state = 'done'
          order by coalesce(f.part, '') = 'Base', f.volume_mm3 desc nulls last limit 1) as cover
      from models m where ${match} order by m.id desc limit 12`)
    out.push({
      id: w.id,
      name: w.name,
      note: w.note,
      kits: kits.rows.map((k) => ({
        id: k.id,
        title: k.title,
        previewUrl: k.thumbnail_key
          ? `/api/models/${k.id}/thumbnail`
          : k.cover
            ? renderUrl(k.cover, 'thumb.png')
            : null,
      })),
      newCount: kits.rows.filter((k) => k.id > Math.max(seen, w.sinceModelId)).length,
    })
  }
  return out
}

export async function addWanted(db: Db, user: User, name: string, note: string | null): Promise<number> {
  const [row] = await db
    .insert(wanted)
    .values({ userId: user.id, name: name.trim().slice(0, 90), note, sinceModelId: await maxModelId(db) })
    .returning({ id: wanted.id })
  return row?.id ?? 0
}

export async function deleteWanted(db: Db, user: User, id: number): Promise<void> {
  await db.delete(wanted).where(and(eq(wanted.id, id), eq(wanted.userId, user.id)))
}

export async function markWantedSeen(db: Db, user: User): Promise<void> {
  await setSetting(db, user, 'wanted:seen', await maxModelId(db))
}

/** Anzahl neuer Treffer für das Badge in der Navigation */
export async function wantedBadge(db: Db, user: User): Promise<number> {
  return (await myWanted(db, user)).reduce((s, w) => s + w.newCount, 0)
}

// ── Meine Armee ────────────────────────────────────────────────────────────

export async function army(db: Db, user: User): Promise<ArmyRow[]> {
  const rows = await db.execute<{
    faction: string
    models: number
    copies: number
    painted: number
    painted_copies: number
  }>(sql`
    select coalesce(t.faction, 'Unbekannt') as faction, count(*)::int as models, sum(t.qty)::int as copies,
      count(*) filter (where t.painted)::int as painted,
      coalesce(sum(t.qty) filter (where t.painted), 0)::int as painted_copies
    from (select distinct on (mk.file_sha) mk.qty, mk.painted, m.faction
          from marks mk join model_files f on f.sha256 = mk.file_sha join models m on m.id = f.model_id
          where mk.user_id = ${user.id} and mk.printed order by mk.file_sha, f.id) t
    group by 1 order by 3 desc`)
  return rows.rows.map((r) => ({
    faction: r.faction,
    models: r.models,
    copies: r.copies,
    painted: r.painted,
    paintedCopies: r.painted_copies,
  }))
}

// ── Einstellungen je Benutzer ──────────────────────────────────────────────

export async function getSetting(db: Db, user: User, key: string): Promise<unknown> {
  const [row] = await db
    .select({ value: userSettings.value })
    .from(userSettings)
    .where(and(eq(userSettings.userId, user.id), eq(userSettings.key, key)))
  return row?.value ?? null
}

export async function setSetting(db: Db, user: User, key: string, value: unknown): Promise<void> {
  if (JSON.stringify(value ?? null).length > 1_000_000) throw new BadRequestError('Einstellung ist zu groß.')
  if (value === null) {
    await db.delete(userSettings).where(and(eq(userSettings.userId, user.id), eq(userSettings.key, key)))
    return
  }
  await db
    .insert(userSettings)
    .values({ userId: user.id, key, value })
    .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value, updatedAt: new Date() } })
}

// ── Meldungen ("Label falsch?") ────────────────────────────────────────────

export async function flagFile(db: Db, user: User, fileId: number, input: FlagInput): Promise<void> {
  const f = await fileById(db, fileId)
  // eine offene Meldung je Datei und Mitglied
  await db.delete(flags).where(and(eq(flags.fileSha, f.sha), eq(flags.userId, user.id), eq(flags.status, 'open')))
  await db.insert(flags).values({
    fileSha: f.sha,
    userId: user.id,
    note: input.note ?? null,
    suggestedPart: input.suggestedPart ?? null,
  })
}

export async function unflagFile(db: Db, user: User, fileId: number): Promise<void> {
  const f = await fileById(db, fileId)
  const cond = and(eq(flags.fileSha, f.sha), eq(flags.status, 'open'))
  await db.delete(flags).where(user.role === 'admin' ? cond : and(cond, eq(flags.userId, user.id)))
}

export async function listFlags(db: Db, viewer: User, status: 'open' | 'all'): Promise<FlagEntry[]> {
  const rows = await db.execute<{
    id: number
    file_sha: string
    user_id: number
    display_name: string
    note: string | null
    suggested_part: string | null
    status: FlagEntry['status']
    created_at: Date
  }>(sql`select g.*, u.display_name from flags g join users u on u.id = g.user_id
    ${status === 'open' ? sql`where g.status = 'open'` : sql``} order by g.id desc limit 500`)
  const ids = await idsForShas(
    db,
    rows.rows.map((r) => r.file_sha),
  )
  const parts = new Map((await partsByIds(db, viewer.id, [...new Set(ids.values())])).map((p) => [p.id, p]))
  return rows.rows.map((r) => ({
    id: r.id,
    fileSha: r.file_sha,
    file: parts.get(ids.get(r.file_sha) ?? -1) ?? null,
    user: { id: r.user_id, displayName: r.display_name },
    note: r.note,
    suggestedPart: r.suggested_part,
    status: r.status,
    createdAt: new Date(r.created_at).toISOString(),
  }))
}

/** Admin: Meldung übernehmen (vorgeschlagener Teiletyp wird gesetzt) oder verwerfen */
export async function resolveFlag(db: Db, id: number, action: 'apply' | 'dismiss'): Promise<void> {
  const [g] = await db.select().from(flags).where(eq(flags.id, id))
  if (!g) throw new NotFoundError('Meldung nicht gefunden.')
  if (action === 'apply' && g.suggestedPart) {
    await db
      .update(modelFiles)
      .set({ part: g.suggestedPart, userEdited: true, checked: true })
      .where(eq(modelFiles.sha256, g.fileSha))
  }
  await db
    .update(flags)
    .set({ status: action === 'apply' ? 'applied' : 'dismissed', resolvedAt: new Date() })
    .where(eq(flags.id, id))
}

// ── Größe von Hand ─────────────────────────────────────────────────────────

/** factor 1 = Datei hat schon die richtige Größe; die Wahl schlägt spätere Schätzungen */
export async function setUserScale(db: Db, items: { fileId: number; factor: number }[]): Promise<void> {
  for (const item of items) {
    const [f] = await db
      .select({ sha: modelFiles.sha256, x: modelFiles.sizeX, y: modelFiles.sizeY, z: modelFiles.sizeZ })
      .from(modelFiles)
      .where(eq(modelFiles.id, item.fileId))
    if (!f) continue
    const s = Math.max(f.x ?? 0, f.y ?? 0, f.z ?? 0)
    const values = {
      fileSha: f.sha,
      factor: item.factor,
      why: Math.abs(item.factor - 1) < 1e-3 ? 'eigene Angabe: Größe stimmt' : 'eigene Angabe',
      fromMm: Math.round(s * 10) / 10,
      toMm: Math.round(s * item.factor * 10) / 10,
      source: 'user' as const,
    }
    await db.insert(scaleFixes).values(values).onConflictDoUpdate({ target: scaleFixes.fileSha, set: values })
  }
}
