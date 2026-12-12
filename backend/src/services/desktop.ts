/**
 * Daten aus der Desktop-App übernehmen (data/catalog.db, optional als ZIP mit dem Ordner photos/).
 *
 * Zuordnung über den Inhalt: Die Desktop-App merkt sich Dateien per SHA-1, die Web-App speichert die SHA-1
 * jeder Datei mit. Was es in der Web-Bibliothek (noch) nicht gibt, wird übersprungen und gezählt;
 * ein zweiter Lauf nach dem Bibliotheks-Import holt es nach. Mehrfaches Importieren verdoppelt nichts.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { User } from '@3dino/shared'
import { PART_TYPES, ROSTER_ROLES } from '@3dino/shared'
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import yauzl from 'yauzl-promise'
import type { Db } from '../db/client.ts'
import {
  flags,
  lists,
  marks,
  modelFiles,
  models,
  photos,
  printLog,
  recipeLinks,
  recipes,
  rosters,
  scaleFixes,
  userSettings,
  wanted,
} from '../db/schema.ts'
import { BadRequestError } from '../errors.ts'
import { detectImage } from '../storage/filetypes.ts'
import type { FileStorage } from '../storage/types.ts'

export interface DesktopImportResult {
  marks: number
  edits: number
  log: number
  photos: number
  recipes: number
  rosters: number
  wanted: number
  lists: number
  scaleFixes: number
  flags: number
  arrangements: number
  /** Einträge, deren Datei es in der Web-Bibliothek nicht gibt */
  unmatched: number
}

type Row = Record<string, unknown>
const SHA1 = /^[0-9a-f]{40}$/

async function openSqlite(file: string) {
  // node:sqlite ist in Node 22/24 eingebaut (Node 22 zeigt dabei eine "experimental"-Warnung)
  const { DatabaseSync } = await import('node:sqlite')
  return new DatabaseSync(file, { readOnly: true })
}

/** Liest catalog.db (und Fotos) aus einer hochgeladenen Datei: .db direkt oder ZIP mit catalog.db + photos/ */
export async function importDesktop(
  db: Db,
  storage: FileStorage,
  user: User,
  upload: Buffer,
): Promise<DesktopImportResult> {
  const dir = await mkdtemp(path.join(tmpdir(), '3dino-desktop-'))
  const photoFiles = new Map<string, Buffer>()
  try {
    const dbFile = path.join(dir, 'catalog.db')
    if (upload.subarray(0, 16).toString('latin1').startsWith('SQLite format 3')) {
      await writeFile(dbFile, upload)
    } else if (upload[0] === 0x50 && upload[1] === 0x4b) {
      const zipFile = path.join(dir, 'upload.zip')
      await writeFile(zipFile, upload)
      const zip = await yauzl.open(zipFile, { validateFilenames: false })
      let found = false
      try {
        for await (const entry of zip) {
          const name = entry.filename.replace(/\\/g, '/')
          const base = name.split('/').pop() ?? ''
          if (base === 'catalog.db') {
            await writeFile(
              dbFile,
              await (await entry.openReadStream()).toArray().then((c) => Buffer.concat(c as Buffer[])),
            )
            found = true
          } else if (/(^|\/)photos\/[0-9a-f]{32}\.jpg$/.test(name) && entry.uncompressedSize < 20 * 1024 * 1024) {
            photoFiles.set(base, Buffer.concat((await (await entry.openReadStream()).toArray()) as Buffer[]))
          }
        }
      } finally {
        await zip.close()
      }
      if (!found) throw new BadRequestError('In der ZIP fehlt catalog.db.')
    } else {
      throw new BadRequestError('Bitte data/catalog.db oder eine ZIP des data-Ordners hochladen.')
    }
    const sqlite = await openSqlite(dbFile)
    try {
      return await importFrom(
        db,
        storage,
        user,
        (q) => {
          try {
            return sqlite.prepare(q).all() as Row[]
          } catch {
            return [] // ältere catalog.db ohne diese Tabelle
          }
        },
        photoFiles,
      )
    } finally {
      sqlite.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function importFrom(
  db: Db,
  storage: FileStorage,
  user: User,
  all: (q: string) => Row[],
  photoFiles: Map<string, Buffer>,
): Promise<DesktopImportResult> {
  const res: DesktopImportResult = {
    marks: 0,
    edits: 0,
    log: 0,
    photos: 0,
    recipes: 0,
    rosters: 0,
    wanted: 0,
    lists: 0,
    scaleFixes: 0,
    flags: 0,
    arrangements: 0,
    unmatched: 0,
  }
  // SHA-1 (Desktop) -> SHA-256 (Web)
  const shaRows = await db
    .selectDistinct({ sha1: modelFiles.sha1, sha256: modelFiles.sha256 })
    .from(modelFiles)
    .where(isNotNull(modelFiles.sha1))
  const map = new Map(shaRows.map((r) => [r.sha1 as string, r.sha256]))
  const to256 = (key: unknown): string | null => {
    const k = String(key ?? '')
    if (!SHA1.test(k)) return null
    return map.get(k) ?? null
  }
  const str = (v: unknown, max: number) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max))

  // Markierungen
  for (const r of all('select * from marks')) {
    const sha = to256(r.key)
    if (!sha) {
      res.unmatched++
      continue
    }
    const m = {
      favourite: Boolean(r.favourite),
      printed: Boolean(r.printed),
      painted: Boolean(r.painted),
      qty: Number(r.qty ?? 0),
      note: str(r.note, 500),
    }
    await db
      .insert(marks)
      .values({ userId: user.id, fileSha: sha, ...m })
      .onConflictDoUpdate({ target: [marks.userId, marks.fileSha], set: m })
    res.marks++
  }

  // Von Hand geänderte Namen und Angaben: Dateien per SHA-1, Kits per Quellpfad
  for (const r of all('select * from user_edits')) {
    let fields: Record<string, unknown>
    try {
      fields = JSON.parse(String(r.fields))
    } catch {
      continue
    }
    const key = String(r.key)
    if (key.startsWith('kit:')) {
      const set: Partial<typeof models.$inferInsert> = {}
      if ('title' in fields) set.title = str(fields.title, 200) ?? 'Ohne Titel'
      for (const k of ['faction', 'category', 'scale', 'description'] as const) {
        if (k in fields) set[k] = str(fields[k], k === 'description' ? 4000 : k === 'scale' ? 50 : 100)
      }
      if ('tags' in fields)
        set.tags = String(fields.tags ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 30)
      if (Object.keys(set).length) {
        const done = await db
          .update(models)
          .set(set)
          .where(eq(models.source, key.slice(4)))
          .returning({ id: models.id })
        res.edits += done.length
      }
      continue
    }
    if (!SHA1.test(key)) continue
    const set: Partial<typeof modelFiles.$inferInsert> = { userEdited: true }
    if ('title' in fields) set.title = str(fields.title, 200)
    if ('part' in fields)
      set.part = (PART_TYPES as readonly string[]).includes(String(fields.part)) ? String(fields.part) : null
    if ('support' in fields)
      set.support = fields.support === 'presupported' || fields.support === 'unsupported' ? fields.support : null
    if ('tags' in fields) set.tags = str(fields.tags, 300)
    const done = await db.update(modelFiles).set(set).where(eq(modelFiles.sha1, key)).returning({ id: modelFiles.id })
    if (done.length) res.edits++
    else res.unmatched++
  }

  // Kit-Angaben aus der Durchsicht (Einheit, Typ, Ära, Rüstung …) und geprüfte Teile
  for (const k of all(
    'select source,title,faction,category,scale,unit,utype,era,armour from kits where source is not null',
  )) {
    await db
      .update(models)
      .set({
        unit: str(k.unit, 120),
        utype: str(k.utype, 60),
        era: str(k.era, 60),
        armour: str(k.armour, 120),
        faction: sql`coalesce(${models.faction}, ${str(k.faction, 100)})`,
        category: sql`coalesce(${models.category}, ${str(k.category, 100)})`,
        scale: sql`coalesce(${models.scale}, ${str(k.scale, 50)})`,
      })
      .where(eq(models.source, String(k.source)))
  }
  for (const f of all('select distinct sha1,part,title,checked from files where checked=1 and sha1 is not null')) {
    await db
      .update(modelFiles)
      .set({
        checked: true,
        part: (PART_TYPES as readonly string[]).includes(String(f.part)) ? String(f.part) : sql`${modelFiles.part}`,
      })
      .where(and(eq(modelFiles.sha1, String(f.sha1)), eq(modelFiles.userEdited, false)))
  }

  // Druck-Log (ohne Doppelte: gleiche Datei, gleiches Datum, gleiches Ergebnis)
  for (const r of all('select * from printlog')) {
    const sha = to256(r.key)
    if (!sha) {
      res.unmatched++
      continue
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.date)) ? String(r.date) : new Date().toISOString().slice(0, 10)
    const result = r.result === 'failed' ? 'failed' : 'ok'
    const [dup] = await db
      .select({ id: printLog.id })
      .from(printLog)
      .where(
        and(
          eq(printLog.userId, user.id),
          eq(printLog.fileSha, sha),
          eq(printLog.date, date),
          eq(printLog.result, result),
        ),
      )
    if (dup) continue
    await db.insert(printLog).values({
      userId: user.id,
      fileSha: sha,
      fileName: str(r.name, 300) ?? 'Datei',
      modelTitle: str(r.kit, 200),
      date,
      result,
      resin: str(r.resin, 120),
      settings: str(r.settings, 200),
      note: str(r.note, 500),
      fixed: Boolean(r.fixed),
    })
    res.log++
  }

  // Fotos (nur, wenn die ZIP den photos-Ordner enthält)
  for (const r of all('select * from photos')) {
    const sha = to256(r.key)
    const data = photoFiles.get(String(r.file))
    if (!sha || !data || detectImage(data)?.format !== 'jpg') {
      if (!sha) res.unmatched++
      continue
    }
    const key = `photos/desktop-${String(r.file).replace(/[^0-9a-f.]/g, '')}`
    if (await storage.exists(key)) continue
    await storage.save(key, Readable.from([data]))
    await db.insert(photos).values({ userId: user.id, fileSha: sha, storageKey: key })
    res.photos++
  }

  // Farbrezepte (+ Verknüpfungen), gleiche Namen werden aktualisiert statt verdoppelt
  const recipeIds = new Map<number, number>()
  for (const r of all('select * from recipes')) {
    const name = str(r.name, 90) ?? 'Ohne Namen'
    const values = { name, faction: str(r.faction, 100), paints: String(r.paints ?? ''), steps: String(r.steps ?? '') }
    const [old] = await db
      .select({ id: recipes.id })
      .from(recipes)
      .where(and(eq(recipes.userId, user.id), eq(recipes.name, name)))
    if (old) {
      await db.update(recipes).set(values).where(eq(recipes.id, old.id))
      recipeIds.set(Number(r.id), old.id)
    } else {
      const [row] = await db
        .insert(recipes)
        .values({ ...values, userId: user.id })
        .returning({ id: recipes.id })
      if (row) recipeIds.set(Number(r.id), row.id)
    }
    res.recipes++
  }
  for (const r of all('select * from recipe_links')) {
    const sha = to256(r.key)
    const rid = recipeIds.get(Number(r.recipe_id))
    if (!sha || !rid) continue
    await db
      .insert(recipeLinks)
      .values({ userId: user.id, fileSha: sha, recipeId: rid })
      .onConflictDoUpdate({ target: [recipeLinks.userId, recipeLinks.fileSha], set: { recipeId: rid } })
  }

  // Armeelisten
  for (const r of all('select * from rosters')) {
    let units: Row[] = []
    try {
      units = JSON.parse(String(r.units ?? '[]'))
    } catch {}
    const name = str(r.name, 90) ?? 'Meine Armee'
    const clean = units
      .filter((u) => String(u.name ?? '').trim())
      .map((u) => ({
        role: (ROSTER_ROLES as readonly string[]).includes(String(u.role))
          ? (u.role as (typeof ROSTER_ROLES)[number])
          : 'Other',
        name: String(u.name).trim().slice(0, 90),
        want: Math.max(0, Number(u.want ?? 0) || 0),
      }))
    const [old] = await db
      .select({ id: rosters.id })
      .from(rosters)
      .where(and(eq(rosters.userId, user.id), eq(rosters.name, name)))
    if (old)
      await db
        .update(rosters)
        .set({ faction: str(r.faction, 100), units: clean })
        .where(eq(rosters.id, old.id))
    else await db.insert(rosters).values({ userId: user.id, name, faction: str(r.faction, 100), units: clean })
    res.rosters++
  }

  // Gesucht
  const [top] = await db.select({ n: sql<number>`coalesce(max(${models.id}), 0)::int` }).from(models)
  for (const r of all('select * from wishes')) {
    const name = str(r.name, 90)
    if (!name) continue
    const [old] = await db
      .select({ id: wanted.id })
      .from(wanted)
      .where(and(eq(wanted.userId, user.id), eq(wanted.name, name)))
    if (old) continue
    await db.insert(wanted).values({ userId: user.id, name, note: str(r.note, 300), sinceModelId: top?.n ?? 0 })
    res.wanted++
  }

  // Listen und Kitbashes (Einträge über SHA-1)
  for (const r of all('select * from lists')) {
    let data: { items?: Row[]; extra?: unknown } = {}
    try {
      data = JSON.parse(String(r.data ?? '{}'))
    } catch {}
    const items = (data.items ?? [])
      .map((it) => {
        const { key, id, ...rest } = it
        void id
        const sha = to256(key)
        return sha ? { ...rest, fileSha: sha } : null
      })
      .filter((x): x is Row & { fileSha: string } => x !== null)
    const name = str(r.name, 90) ?? 'Ohne Namen'
    const kind = r.kind === 'kitbash' || r.kind === 'squad' ? r.kind : 'selection'
    const [old] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.userId, user.id), eq(lists.name, name), eq(lists.kind, kind)))
    const value = { items, extra: (data.extra as Record<string, unknown>) ?? null }
    if (old) await db.update(lists).set({ data: value }).where(eq(lists.id, old.id))
    else await db.insert(lists).values({ userId: user.id, name, kind, data: value })
    res.lists++
  }

  // Größenkorrekturen (eigene Angaben gewinnen)
  const own = new Map(all('select * from user_scale').map((r) => [String(r.sha1), Number(r.factor)]))
  for (const r of all('select * from scale_fixes')) {
    const sha = to256(r.sha1)
    if (!sha) continue
    const values = {
      fileSha: sha,
      factor: Number(r.factor),
      why: str(r.why, 300) ?? 'aus der Desktop-App',
      fromMm: r.from_mm === null ? null : Number(r.from_mm),
      toMm: r.to_mm === null ? null : Number(r.to_mm),
      source: own.has(String(r.sha1)) ? ('user' as const) : ('auto' as const),
    }
    if (!Number.isFinite(values.factor) || values.factor <= 0) continue
    await db.insert(scaleFixes).values(values).onConflictDoUpdate({ target: scaleFixes.fileSha, set: values })
    res.scaleFixes++
  }
  for (const [sha1, factor] of own) {
    const sha = to256(sha1)
    if (!sha || Math.abs(factor - 1) > 1e-3) continue // Faktor 1 = "Größe stimmt"
    const values = {
      fileSha: sha,
      factor: 1,
      why: 'eigene Angabe: Größe stimmt',
      fromMm: null,
      toMm: null,
      source: 'user' as const,
    }
    await db.insert(scaleFixes).values(values).onConflictDoUpdate({ target: scaleFixes.fileSha, set: values })
  }

  // Meldungen
  for (const r of all('select * from flags')) {
    const sha = to256(r.key)
    if (!sha) continue
    const status = r.status === 'applied' || r.status === 'dismissed' ? r.status : 'open'
    const [old] = await db
      .select({ id: flags.id })
      .from(flags)
      .where(and(eq(flags.fileSha, sha), eq(flags.userId, user.id)))
    if (old) continue
    await db.insert(flags).values({
      fileSha: sha,
      userId: user.id,
      note: str(r.note, 300),
      suggestedPart: (PART_TYPES as readonly string[]).includes(String(r.suggested)) ? String(r.suggested) : null,
      status,
    })
    res.flags++
  }

  // Anordnungen "ganzes Kit in 3D" (Schlüssel assembly:<Quelle> -> assembly:<Kit-ID>)
  const settings = all("select k,v from settings where k like 'assembly:%'")
  if (settings.length) {
    const sources = settings.map((s) => String(s.k).slice('assembly:'.length))
    const kits = await db
      .select({ id: models.id, source: models.source })
      .from(models)
      .where(inArray(models.source, sources))
    const ids = new Map(kits.map((k) => [k.source, k.id]))
    for (const s of settings) {
      const id = ids.get(String(s.k).slice('assembly:'.length))
      if (!id) continue
      let value: unknown
      try {
        value = JSON.parse(String(s.v))
      } catch {
        continue
      }
      await db
        .insert(userSettings)
        .values({ userId: user.id, key: `assembly:${id}`, value })
        .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value } })
      res.arrangements++
    }
  }
  return res
}

/** Für Tests: eine catalog.db mit dem Desktop-Schema aus SQL-Befehlen bauen */
export async function buildTestCatalog(statements: string[]): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), '3dino-cat-'))
  try {
    const file = path.join(dir, 'catalog.db')
    const { DatabaseSync } = await import('node:sqlite')
    const d = new DatabaseSync(file)
    for (const s of statements) d.exec(s)
    d.close()
    return await readFile(file)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
