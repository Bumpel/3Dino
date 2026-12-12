/**
 * Katalogabfragen: Teile (Dateien) und Kits (Modelle) mit allen Filtern der Desktop-App.
 *
 * Die Abfragen stehen als SQL-Text mit Platzhaltern (drizzle `sql`-Vorlage): Werte werden nie in den Text
 * eingesetzt, sondern als Parameter geschickt. Feste Teile wie Spaltennamen kommen nur aus diesem Code.
 */
import {
  type CatalogFilter,
  catalogFilterSchema,
  type Facet,
  type Mark,
  type PartList,
  type PartListQuery,
  type PartSummary,
  partListQuerySchema,
  TAG_DO_NOT_PRINT,
  TAG_UNCERTAIN,
} from '@3dino/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { escapeLike } from './search.ts'

/** Spalten für ein Teil. $1 = angemeldeter Benutzer (für Markierungen und Druckliste) */
export function partSelect(userId: number): SQL {
  return sql`
  select f.*, m.title as model_title, m.faction, m.category, m.scale, m.folder,
    mk.favourite, mk.printed, mk.painted, mk.qty, mk.note as mark_note, (mk.user_id is not null) as has_mark,
    fl.note as flag_note, fl.suggested_part as flag_part, (fl.id is not null) as flagged,
    sf.factor as sf_factor, sf.why as sf_why, sf.from_mm as sf_from, sf.to_mm as sf_to, sf.source as sf_source,
    exists(select 1 from print_list_items p where p.user_id = ${userId} and p.file_id = f.id) as in_print_list,
    exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id) as is_copy,
    (select ph.id from photos ph where ph.file_sha = f.sha256 order by ph.id limit 1) as photo_id
  from model_files f
  join models m on m.id = f.model_id
  left join marks mk on mk.user_id = ${userId} and mk.file_sha = f.sha256
  left join lateral (select g.id, g.note, g.suggested_part from flags g
    where g.file_sha = f.sha256 and g.status = 'open' order by g.id desc limit 1) fl on true
  left join scale_fixes sf on sf.file_sha = f.sha256`
}

export type PartRow = Record<string, unknown> & {
  id: number
  model_id: number
  sha256: string
  kind: PartSummary['kind']
  format: string
}

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v))

export function renderUrl(sha256: string, what: 'thumb.png' | 'sheet.png' | 'view.stl'): string {
  return `/api/renders/${sha256}/${what}`
}

export function toPart(r: PartRow): PartSummary {
  const done = r.render_state === 'done'
  const sx = num(r.size_x)
  const sy = num(r.size_y)
  const sz = num(r.size_z)
  const hasMesh = num(r.triangles) !== null
  const isViewable = r.kind === 'mesh' && ['stl', 'obj', '3mf'].includes(r.format)
  const mark: Mark | null = r.has_mark
    ? {
        favourite: Boolean(r.favourite),
        printed: Boolean(r.printed),
        painted: Boolean(r.painted),
        qty: Number(r.qty ?? 0),
        note: str(r.mark_note),
      }
    : null
  return {
    id: r.id,
    modelId: r.model_id,
    modelTitle: String(r.model_title ?? ''),
    faction: str(r.faction),
    category: str(r.category),
    scale: str(r.scale),
    folder: str(r.folder),
    kind: r.kind,
    originalName: String(r.original_name),
    dir: String(r.dir ?? ''),
    title: str(r.title) ?? String(r.original_name),
    format: r.format,
    sizeBytes: Number(r.size_bytes),
    position: Number(r.position ?? 0),
    sha256: r.sha256,
    part: str(r.part),
    support: str(r.support) as PartSummary['support'],
    tags: str(r.tags),
    baseMm: str(r.base_mm),
    checked: Boolean(r.checked),
    userEdited: Boolean(r.user_edited),
    triangles: num(r.triangles),
    size: sx === null || sy === null || sz === null ? null : { x: sx, y: sy, z: sz },
    volumeMm3: num(r.volume_mm3),
    shells: num(r.shells),
    openEdges: num(r.open_edges),
    analysisError: str(r.analysis_error),
    renderState: r.render_state as PartSummary['renderState'],
    thumbUrl: r.kind === 'image' ? `/api/files/${r.id}` : done ? renderUrl(r.sha256, 'thumb.png') : null,
    sheetUrl: done && hasMesh ? renderUrl(r.sha256, 'sheet.png') : null,
    meshUrl: isViewable
      ? `/api/files/${r.id}`
      : r.kind === 'slicer' && r.view_key
        ? renderUrl(r.sha256, 'view.stl')
        : null,
    meshFormat: isViewable ? (r.format as 'stl' | 'obj' | '3mf') : r.kind === 'slicer' && r.view_key ? 'stl' : null,
    downloadUrl: `/api/files/${r.id}?download=1`,
    flag: r.flagged ? { note: str(r.flag_note), suggestedPart: str(r.flag_part) } : null,
    // Faktor 1 = "Größe stimmt" (eigene Angabe): keine Korrektur anzeigen
    scaleFix:
      r.sf_factor === null || r.sf_factor === undefined || Math.abs(Number(r.sf_factor) - 1) < 1e-3
        ? null
        : {
            factor: Number(r.sf_factor),
            why: String(r.sf_why),
            fromMm: num(r.sf_from),
            toMm: num(r.sf_to),
            source: r.sf_source === 'user' ? 'user' : 'auto',
          },
    mark,
    inPrintList: Boolean(r.in_print_list),
    isCopy: Boolean(r.is_copy),
    photoUrl: r.photo_id ? `/api/photos/${r.photo_id}` : null,
  }
}

const eqOrNone = (column: SQL, value: string | undefined): SQL | null => {
  if (!value) return null
  return value === '(none)' ? sql`${column} is null` : sql`${column} = ${value}`
}

/** Bedingungen auf Kit-Ebene (Tabelle models, Alias m) */
function modelConditions(f: CatalogFilter): SQL[] {
  const out: (SQL | null)[] = [
    eqOrNone(sql`m.faction`, f.faction),
    eqOrNone(sql`m.category`, f.category),
    eqOrNone(sql`m.scale`, f.scale),
    eqOrNone(sql`m.folder`, f.folder),
    eqOrNone(sql`m.utype`, f.utype),
    eqOrNone(sql`m.era`, f.era),
    f.armour ? sql`m.armour ilike ${`%${escapeLike(f.armour)}%`}` : null,
    f.owner ? sql`m.owner_id = ${f.owner}` : null,
  ]
  return out.filter((x): x is SQL => x !== null)
}

const MINE: Record<string, SQL> = {
  favourite: sql`mk.favourite`,
  printed: sql`mk.printed`,
  painted: sql`mk.painted`,
  printed_unpainted: sql`mk.printed and not mk.painted`,
  unprinted: sql`not coalesce(mk.printed, false)`,
}

/** Bedingungen auf Teil-Ebene (Tabelle model_files, Alias f; Markierungen mk; Flags fl) */
function fileConditions(f: CatalogFilter): SQL[] {
  const out: (SQL | null)[] = [eqOrNone(sql`f.part`, f.part), eqOrNone(sql`f.base_mm`, f.base)]
  if (f.support) out.push(f.support === '(unknown)' ? sql`f.support is null` : sql`f.support = ${f.support}`)
  if (f.checked === 'checked') out.push(sql`f.checked`)
  if (f.checked === 'unchecked') out.push(sql`not f.checked`)
  if (f.checked === 'uncertain') out.push(sql`f.tags ilike ${`%${TAG_UNCERTAIN}%`}`)
  if (f.checked === 'flagged')
    out.push(sql`exists(select 1 from flags g where g.file_sha = f.sha256 and g.status = 'open')`)
  if (f.mine) out.push(MINE[f.mine] ?? null)
  return out.filter((x): x is SQL => x !== null)
}

const PART_TEXT = sql`concat_ws(' ', f.original_name, f.title, f.dir, f.part, f.support, f.tags, f.base_mm)`
const MODEL_TEXT = sql`concat_ws(' ', m.title, m.description, m.faction, m.category, m.scale, m.unit, m.utype, m.era, m.armour, m.folder, m.source, array_to_string(m.tags, ' '))`

function terms(q: string | undefined): string[] {
  return (q ?? '').split(/\s+/).filter(Boolean)
}

const and = (parts: SQL[]): SQL => (parts.length ? sql.join(parts, sql` and `) : sql`true`)

/** Für die Teile-Ansicht: alles flach auf Teil-Ebene */
function partWhere(q: ReturnType<typeof partListQuerySchema.parse>): SQL {
  const c = [...modelConditions(q), ...fileConditions(q)]
  for (const t of terms(q.q)) {
    const like = `%${escapeLike(t)}%`
    c.push(sql`(${PART_TEXT} ilike ${like} or ${MODEL_TEXT} ilike ${like})`)
  }
  if (q.copies !== '1') c.push(sql`not exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id)`)
  if (q.printable === '1') c.push(sql`(f.tags is null or f.tags not ilike ${`%${TAG_DO_NOT_PRINT}%`})`)
  if (q.kind) c.push(sql`f.kind = ${q.kind}`)
  else c.push(sql`f.kind <> 'image'`)
  if (q.model) c.push(sql`f.model_id = ${q.model}`)
  return and(c)
}

const PART_SORTS: Record<string, SQL> = {
  name: sql`lower(coalesce(f.title, f.original_name)), f.id`,
  size: sql`greatest(f.size_x, f.size_y, f.size_z) desc nulls last, f.id`,
  new: sql`f.id desc`,
  tris: sql`f.triangles desc nulls last, f.id`,
  volume: sql`f.volume_mm3 desc nulls last, f.id`,
}

export async function listParts(db: Db, userId: number, input: PartListQuery): Promise<PartList> {
  const q = partListQuerySchema.parse(input)
  const where = partWhere(q)
  const base = partSelect(userId)
  const count = await db.execute<{ n: number }>(sql`select count(*)::int as n from (${base} where ${where}) t`)
  const rows = await db.execute<PartRow>(
    sql`${base} where ${where} order by ${PART_SORTS[q.sort] ?? PART_SORTS.name} limit ${q.limit} offset ${q.offset}`,
  )
  return { total: count.rows[0]?.n ?? 0, items: rows.rows.map(toPart) }
}

/** Nur die IDs (für "Alle zur Druckliste") */
export async function partIds(db: Db, userId: number, input: PartListQuery): Promise<number[]> {
  const q = partListQuerySchema.parse({ ...input, limit: 500 })
  const rows = await db.execute<{ id: number }>(
    sql`select t.id from (${partSelect(userId)} where ${partWhere(q)}) t order by t.id limit 5000`,
  )
  return rows.rows.map((r) => r.id)
}

export async function partsByIds(db: Db, userId: number, ids: number[]): Promise<PartSummary[]> {
  if (!ids.length) return []
  const rows = await db.execute<PartRow>(
    sql`${partSelect(userId)} where f.id in (${sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    )})`,
  )
  const byId = new Map(rows.rows.map((r) => [r.id, toPart(r)]))
  return ids.map((i) => byId.get(i)).filter((p): p is PartSummary => Boolean(p))
}

export async function partsWhere(db: Db, userId: number, where: SQL, order: SQL = sql`f.id`, limit = 500) {
  const rows = await db.execute<PartRow>(sql`${partSelect(userId)} where ${where} order by ${order} limit ${limit}`)
  return rows.rows.map(toPart)
}

/**
 * Für die Kit-Ansicht: Kit-Bedingungen direkt, Teil-Bedingungen als "es gibt ein Teil, das …".
 * Rückgabe: SQL-Bedingung über die Tabelle models (Alias m).
 */
export function kitWhere(input: CatalogFilter, userId: number): SQL {
  const f = catalogFilterSchema.parse(input)
  const c = modelConditions(f)
  for (const t of terms(f.q)) {
    const like = `%${escapeLike(t)}%`
    c.push(sql`(${MODEL_TEXT} ilike ${like}
      or exists(select 1 from users u where u.id = m.owner_id and u.display_name ilike ${like})
      or exists(select 1 from model_files f where f.model_id = m.id and ${PART_TEXT} ilike ${like}))`)
  }
  const fileConds = fileConditions({ ...f, mine: f.mine === 'unprinted' ? undefined : f.mine })
  if (fileConds.length) {
    c.push(sql`exists(select 1 from model_files f
      left join marks mk on mk.user_id = ${userId} and mk.file_sha = f.sha256
      where f.model_id = m.id and ${and(fileConds)})`)
  }
  if (f.mine === 'unprinted') {
    c.push(sql`not exists(select 1 from model_files f join marks mk on mk.user_id = ${userId}
      and mk.file_sha = f.sha256 where f.model_id = m.id and mk.printed)`)
  }
  return and(c)
}

// ── Facetten (Zähler in der Filterleiste) ──────────────────────────────────

const PART_BASE = sql`from model_files f join models m on m.id = f.model_id
  where f.kind <> 'image' and not exists(select 1 from model_files x where x.sha256 = f.sha256 and x.id < f.id)`

async function facet(db: Db, expr: SQL, extra: SQL = sql`true`, order: SQL = sql`2 desc, 1`): Promise<Facet[]> {
  const rows = await db.execute<{ value: string; count: number }>(
    sql`select ${expr} as value, count(*)::int as count ${PART_BASE} and ${extra} group by 1 order by ${order}`,
  )
  return rows.rows.map((r) => ({ value: r.value, count: r.count }))
}

export async function catalogFacets(db: Db, userId: number) {
  const armour = await db.execute<{ armour: string; n: number }>(
    sql`select armour, count(*)::int as n from models where armour is not null group by 1`,
  )
  const armours = new Map<string, number>()
  for (const r of armour.rows) {
    for (const a of r.armour.split(/,\s*/).filter(Boolean)) armours.set(a, (armours.get(a) ?? 0) + r.n)
  }
  const mine = await db.execute<Record<string, number>>(sql`select
      count(*) filter (where favourite)::int as favourite,
      count(*) filter (where printed)::int as printed,
      count(*) filter (where painted)::int as painted,
      count(*) filter (where printed and not painted)::int as printed_unpainted,
      coalesce(sum(qty) filter (where printed), 0)::int as copies
    from marks where user_id = ${userId}`)
  const m = mine.rows[0] ?? {}
  const checked = await db.execute<Record<string, number>>(sql`select
      count(*) filter (where f.checked)::int as checked,
      count(*) filter (where not f.checked)::int as unchecked,
      count(*) filter (where f.tags ilike ${`%${TAG_UNCERTAIN}%`})::int as uncertain ${PART_BASE}`)
  const c = checked.rows[0] ?? {}
  const flagged = await db.execute<{ n: number }>(sql`select count(*)::int as n from flags where status = 'open'`)
  const totals = await db.execute<Record<string, number>>(sql`select
      (select count(*) from models)::int as kits,
      (select count(*) from model_files f where f.kind <> 'image')::int as parts,
      (select count(*) from model_files f where f.kind = 'slicer')::int as slicer,
      (select count(*) from model_files f where f.render_state = 'pending')::int as pending,
      (select count(*) from model_files f where f.render_state = 'error')::int as errors`)
  const t = totals.rows[0] ?? {}
  return {
    scales: await facet(db, sql`coalesce(m.scale, '(none)')`),
    folders: await facet(db, sql`coalesce(m.folder, '(none)')`),
    utypes: await facet(db, sql`m.utype`, sql`m.utype is not null`),
    eras: await facet(db, sql`m.era`, sql`m.era is not null`),
    armours: [...armours.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([value, count]) => ({ value, count })),
    parts: await facet(db, sql`coalesce(f.part, '(none)')`),
    supports: await facet(db, sql`coalesce(f.support, '(unknown)')`),
    bases: await facet(
      db,
      sql`f.base_mm`,
      sql`f.base_mm is not null`,
      sql`nullif(regexp_replace(f.base_mm, '[^0-9].*$', ''), '')::int, 1`,
    ),
    mine: [
      { value: 'favourite', count: m.favourite ?? 0 },
      { value: 'printed', count: m.printed ?? 0 },
      { value: 'painted', count: m.painted ?? 0 },
      { value: 'printed_unpainted', count: m.printed_unpainted ?? 0 },
      { value: 'unprinted', count: 0 },
    ],
    checked: [
      { value: 'checked', count: c.checked ?? 0 },
      { value: 'unchecked', count: c.unchecked ?? 0 },
      { value: 'uncertain', count: c.uncertain ?? 0 },
      { value: 'flagged', count: flagged.rows[0]?.n ?? 0 },
    ],
    totals: {
      kits: t.kits ?? 0,
      parts: t.parts ?? 0,
      slicer: t.slicer ?? 0,
      copiesPrinted: m.copies ?? 0,
      pending: t.pending ?? 0,
      errors: t.errors ?? 0,
    },
  }
}
