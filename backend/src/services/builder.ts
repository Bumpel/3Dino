/**
 * Hilfen zum Bauen (Port aus collection.py und hobby.py): ähnliche Modelle, Versionen, Teil-Details,
 * passende Teile vorschlagen, zufälliges Teil, Teile-Pool für Squads.
 */
import type { PartDetail, PartSummary, Suggestion, User } from '@3dino/shared'
import { TAG_DO_NOT_PRINT } from '@3dino/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { modelFiles, models, similarVectors } from '../db/schema.ts'
import { NotFoundError } from '../errors.ts'
import { type PartRow, partSelect, partsByIds, partsWhere, toPart } from './catalog.ts'
import { gallery, getLog, recipeInfo } from './hobby.ts'
import { SIDE, versionStem } from './tags.ts'

/** gute Teile für Baukasten-Funktionen: keine Kopien, ausgewertet, ohne Supports, druckbar */
const GOOD = sql`f.kind = 'mesh' and f.analysis_error is null and f.triangles is not null
  and not exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id)
  and (f.support is null or f.support <> 'presupported')
  and (f.tags is null or f.tags not ilike ${`%${TAG_DO_NOT_PRINT}%`})`

export async function partDetail(db: Db, viewer: User, id: number): Promise<PartDetail> {
  const rows = await db.execute<PartRow>(sql`${partSelect(viewer.id)} where f.id = ${id}`)
  const row = rows.rows[0]
  if (!row) throw new NotFoundError('Datei nicht gefunden.')
  const part = toPart(row)
  const [model] = await db.select().from(models).where(eq(models.id, part.modelId))
  if (!model) throw new NotFoundError('Modell nicht gefunden.')
  const sameFile = await db.execute<{
    id: number
    original_name: string
    dir: string
    model_id: number
    title: string
  }>(sql`
    select f.id, f.original_name, f.dir, f.model_id, m.title from model_files f join models m on m.id = f.model_id
    where f.sha256 = ${part.sha256} and f.id <> ${id} order by f.id limit 20`)
  // gleicher Name, anderer Inhalt: genau das darf man nicht zusammenwerfen
  const base = part.originalName.split('/').pop() ?? part.originalName
  const sameName = await db.execute<{ id: number; original_name: string; title: string }>(sql`
    select f.id, f.original_name, m.title from model_files f join models m on m.id = f.model_id
    where lower(regexp_replace(f.original_name, '^.*/', '')) = lower(${base}) and f.sha256 <> ${part.sha256}
      and not exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id) limit 12`)
  return {
    ...part,
    model: { id: model.id, title: model.title, ownerId: model.ownerId, source: model.source },
    canEdit: viewer.role === 'admin' || viewer.id === model.ownerId,
    sameFile: sameFile.rows.map((r) => ({
      id: r.id,
      originalName: r.original_name,
      dir: r.dir,
      modelId: r.model_id,
      modelTitle: r.title,
    })),
    sameName: sameName.rows.map((r) => ({ id: r.id, originalName: r.original_name, modelTitle: r.title })),
    versions: await versions(db, viewer, part),
    log: await getLog(db, viewer, { sha: part.sha256, limit: 30 }),
    photos: await gallery(db, viewer, { sha: part.sha256 }),
    recipe: await recipeInfo(db, viewer, part.sha256, part.faction),
  }
}

/** Andere Dateien desselben Kits, die dasselbe Modell sind: vorgestützt, ohne Supports, repariert, hohl */
export async function versions(db: Db, viewer: User, part: PartSummary): Promise<PartSummary[]> {
  const me = versionStem(part.originalName)
  if (!me) return []
  const others = await partsWhere(
    db,
    viewer.id,
    sql`f.model_id = ${part.modelId} and f.id <> ${part.id} and f.kind <> 'image' and f.sha256 <> ${part.sha256}`,
    sql`f.id`,
    2000,
  )
  return others.filter((x) => versionStem(x.originalName) === me && !x.isCopy)
}

/** Formvektoren im Speicher, damit "Mehr wie dieses" nicht jedes Mal alle Vektoren lädt */
const index = { count: -1, shas: [] as string[], vecs: [] as Float32Array[] }

async function loadIndex(db: Db) {
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(similarVectors)
  if (c?.n === index.count) return index
  const rows = await db.select().from(similarVectors)
  index.count = rows.length
  index.shas = rows.map((r) => r.fileSha)
  index.vecs = rows.map((r) => Float32Array.from(r.vec))
  return index
}

/** Ähnlich aussehende Teile (Skalarprodukt der normierten Formvektoren) */
export async function similar(
  db: Db,
  viewer: User,
  fileId: number,
  limit = 24,
): Promise<(PartSummary & { score: number })[]> {
  const [f] = await db.select({ sha: modelFiles.sha256 }).from(modelFiles).where(eq(modelFiles.id, fileId))
  if (!f) throw new NotFoundError('Datei nicht gefunden.')
  const idx = await loadIndex(db)
  const me = idx.vecs[idx.shas.indexOf(f.sha)]
  if (!me) return []
  const scored = idx.vecs.map((v, i) => {
    let s = 0
    for (let k = 0; k < v.length && k < me.length; k++) s += (v[k] ?? 0) * (me[k] ?? 0)
    return { sha: idx.shas[i] as string, s }
  })
  scored.sort((a, b) => b.s - a.s)
  const top = scored.filter((x) => x.sha !== f.sha).slice(0, limit * 2)
  if (!top.length) return []
  const rows = await db.execute<{ sha256: string; id: number }>(sql`
    select sha256, min(id)::int as id from model_files where sha256 in (${sql.join(
      top.map((t) => sql`${t.sha}`),
      sql`, `,
    )}) group by sha256`)
  const ids = new Map(rows.rows.map((r) => [r.sha256, r.id]))
  const parts = new Map((await partsByIds(db, viewer.id, [...ids.values()])).map((p) => [p.sha256, p]))
  const out: (PartSummary & { score: number })[] = []
  for (const t of top) {
    const p = parts.get(t.sha)
    if (p) out.push({ ...p, score: Math.round(t.s * 1000) / 1000 })
    if (out.length >= limit) break
  }
  return out
}

/** Zufälliges Teil für "Überrasch mich" (nur Tabletop-Maßstab, wenn vorhanden) */
export async function randomPart(
  db: Db,
  viewer: User,
  opts: { part?: string; faction?: string },
): Promise<PartSummary | null> {
  const conds = [GOOD, sql`f.triangles < 2500000`]
  if (opts.part) conds.push(sql`f.part = ${opts.part}`)
  if (opts.faction) conds.push(sql`m.faction = ${opts.faction}`)
  const where = sql.join(conds, sql` and `)
  const rows = await db.execute<PartRow>(sql`${partSelect(viewer.id)} where ${where} order by random() limit 1`)
  return rows.rows[0] ? toPart(rows.rows[0]) : null
}

/**
 * Teile, die wahrscheinlich passen: das Gegenstück zum anderen Arm, Teile aus dem Kit des Körpers bzw. der Beine,
 * dann ähnliche Formen.
 */
export async function suggest(
  db: Db,
  viewer: User,
  p: { part: string; other?: number; body?: number; legs?: number },
): Promise<Suggestion[]> {
  const out: Suggestion[] = []
  const seen = new Set<string>()
  const add = (items: PartSummary[], why: string) => {
    for (const d of items) {
      if (seen.has(d.sha256) || d.part !== p.part || d.analysisError) continue
      seen.add(d.sha256)
      out.push({ ...d, why })
    }
  }
  const other = p.other ? (await db.select().from(modelFiles).where(eq(modelFiles.id, p.other)))[0] : undefined
  if (other) {
    const low = (other.originalName.split('/').pop() ?? '').toLowerCase()
    const swap: Record<string, string> = { l: 'r', r: 'l', left: 'right', right: 'left' }
    const twin = low.replace(SIDE, (m, side: string) => m.replace(side, swap[side] ?? side))
    if (twin !== low) {
      add(
        await partsWhere(
          db,
          viewer.id,
          sql`f.model_id = ${other.modelId} and lower(regexp_replace(f.original_name, '^.*/', '')) = ${twin} and ${GOOD}`,
        ),
        'Passendes Gegenstück',
      )
    }
  }
  for (const [id, why] of [
    [p.body, 'Aus demselben Kit wie der Körper'],
    [p.legs, 'Aus demselben Kit wie die Beine'],
  ] as const) {
    if (!id) continue
    const [f] = await db.select({ modelId: modelFiles.modelId }).from(modelFiles).where(eq(modelFiles.id, id))
    if (f)
      add(
        await partsWhere(
          db,
          viewer.id,
          sql`f.model_id = ${f.modelId} and f.part = ${p.part} and ${GOOD}`,
          sql`f.id`,
          30,
        ),
        why,
      )
  }
  if (other) add(await similar(db, viewer, other.id, 24), 'Ähnliche Pose')
  return out.slice(0, 36)
}

/** Alle Teile aus diesen Kits, die man für Squad-Mitglieder kombinieren kann */
export async function squadPool(db: Db, viewer: User, modelIds: number[]): Promise<PartSummary[]> {
  if (!modelIds.length) return []
  return partsWhere(
    db,
    viewer.id,
    sql`f.model_id in (${sql.join(
      modelIds.map((i) => sql`${i}`),
      sql`, `,
    )}) and f.part in ('Legs', 'Torso', 'Head', 'Arm', 'Backpack', 'Shoulder pad', 'Weapon', 'Full model', 'Base') and ${GOOD}`,
    sql`f.id`,
    3000,
  )
}
