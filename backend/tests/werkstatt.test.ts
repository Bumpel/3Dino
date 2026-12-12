/**
 * Die Funktionen aus der Desktop-App: Erkennung, Auswertung, Katalog, Markierungen, Druckliste, Listen, Log,
 * Rezepte, Armeelisten, Gesucht, Meldungen, Größenkorrektur, Baukasten, Exporte, Desktop-Import, Bibliothek.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ModelDetail, PartDetail, PartList, PartSummary } from '@3dino/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import yauzl from 'yauzl-promise'
import yazl from 'yazl'
import { buildTestCatalog } from '../src/services/desktop.ts'
import { LibraryImporter } from '../src/services/library.ts'
import { cubeStl, json, multipart, PNG, processAll, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp()
type H = { cookie: string }

/** Quader x × y × z aus dem Würfel-Helfer */
function boxStl(x: number, y: number, z: number): Buffer {
  const b = Buffer.from(cubeStl(1))
  for (let i = 0; i < 12; i++) {
    for (let k = 0; k < 3; k++) {
      const o = 84 + i * 50 + 12 + k * 12
      b.writeFloatLE(b.readFloatLE(o) * x, o)
      b.writeFloatLE(b.readFloatLE(o + 4) * y, o + 4)
      b.writeFloatLE(b.readFloatLE(o + 8) * z, o + 8)
    }
  }
  return b
}

function zip(entries: Record<string, Buffer>): Promise<Buffer> {
  const z = new yazl.ZipFile()
  for (const [name, data] of Object.entries(entries)) z.addBuffer(data, name)
  z.end()
  const chunks: Buffer[] = []
  return new Promise((resolve) => {
    z.outputStream.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)))
  })
}

async function unzip(buf: Buffer): Promise<Map<string, Buffer>> {
  const z = await yauzl.fromBuffer(buf)
  const out = new Map<string, Buffer>()
  for await (const e of z) out.set(e.filename, Buffer.concat((await (await e.openReadStream()).toArray()) as Buffer[]))
  await z.close()
  return out
}

async function uploadKit(headers: H, files: Record<string, Buffer>, fields: Record<string, string> = {}) {
  const body = multipart(fields, [{ field: 'files', name: 'kit.zip', data: await zip(files) }])
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/models',
    headers: { ...headers, ...body.headers },
    payload: body.payload,
  })
  expect(res.statusCode).toBe(201)
  await processAll(ctx)
  return json<{ id: number }>(res).id
}

const get = async <T>(headers: H, url: string) => {
  const res = await ctx.app.inject({ url, headers })
  expect(res.statusCode, `${url}: ${res.body}`).toBe(200)
  return json<T>(res)
}
const send = async <T>(headers: H, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: unknown) => {
  const res = await ctx.app.inject({ method, url, headers, payload: payload as object })
  expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(200)
  return json<T>(res)
}
const kit = async (headers: H, id: number) => (await get<{ model: ModelDetail }>(headers, `/api/models/${id}`)).model
const byName = (m: ModelDetail, name: string) => m.files.find((f) => f.originalName.endsWith(name)) as PartSummary

const KIT = {
  'Raptors/body_torso.stl': boxStl(20, 12, 25),
  'Raptors/legs/raptor_legs.stl': boxStl(18, 10, 22),
  'Raptors/heads/raptor_head_01.stl': boxStl(8, 8, 9),
  'Raptors/arms/arm_left_bolter.stl': boxStl(6, 6, 18),
  'Raptors/arms/arm_right_bolter.stl': boxStl(6, 6, 18.5),
  'Raptors/arms/arm_left_sword.stl': boxStl(6, 6, 17),
  'Raptors/arms/arm_right_sword.stl': boxStl(6, 6, 17.5),
  'Raptors/arms/arm_left_plasma.stl': boxStl(6, 6, 19),
  'Raptors/base_32mm.stl': boxStl(32, 32, 3),
  'Raptors/supported/raptor_head_01_supported.stl': boxStl(8, 8, 12),
  'Raptors/preview_DO_NOT_PRINT.stl': boxStl(40, 40, 40),
  'Raptors/cover.png': PNG,
}

describe('Erkennung und Auswertung', () => {
  it('Teiletyp, Supports, Titel, do not print, Basengröße, Vorschaubilder', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = await uploadKit(headers, KIT, { title: 'Raptors', faction: 'Night Lords' })
    const m = await kit(headers, id)
    expect(byName(m, 'body_torso.stl')).toMatchObject({ part: 'Torso', dir: 'Raptors', title: 'Body Torso' })
    expect(byName(m, 'raptor_legs.stl').part).toBe('Legs')
    expect(byName(m, 'raptor_head_01.stl').part).toBe('Head')
    expect(byName(m, 'arm_left_bolter.stl').part).toBe('Arm')
    expect(byName(m, 'base_32mm.stl')).toMatchObject({ part: 'Base', baseMm: '32 mm' })
    expect(byName(m, 'raptor_head_01_supported.stl').support).toBe('presupported')
    expect(byName(m, 'preview_DO_NOT_PRINT.stl').tags).toContain('do not print')
    const torso = byName(m, 'body_torso.stl')
    expect(torso).toMatchObject({ renderState: 'done', shells: 1, openEdges: 0, triangles: 12 })
    expect(torso.sheetUrl).toMatch(/^\/api\/renders\/[0-9a-f]{64}\/sheet\.png$/)
    // Titelbild = größtes druckbares Teil (nicht das DO_NOT_PRINT-Modell, Bases nur zuletzt)
    expect(m.previewUrl).toBe(torso.thumbUrl)
    const img = await ctx.app.inject({ url: torso.sheetUrl as string, headers })
    expect(img.statusCode).toBe(200)
    expect(img.rawPayload.subarray(1, 4).toString()).toBe('PNG')
    // Kit-Lücke: Plasma-Arm hat keinen rechten Partner
    expect(m.gaps.join(' ')).toContain('arm_left_plasma.stl hat keine rechte Version')
    expect(m.slicerCount).toBe(0)
    expect(m.pendingCount).toBe(0)
  })

  it('einzelnes Modell in einer Figuren-Kategorie wird "ganzes Modell"; Kopien werden erkannt', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const a = await uploadKit(headers, { 'hero_bust.stl': boxStl(30, 30, 40) }, { category: 'Charakter' })
    expect(byName(await kit(headers, a), 'hero_bust.stl').part).toBe('Full model')
    const b = await uploadKit(headers, { 'hero_bust.stl': boxStl(30, 30, 40) }, { title: 'Zweimal' })
    const copy = (await kit(headers, b)).files[0] as PartSummary
    expect(copy.isCopy).toBe(true)
    expect((await kit(headers, b)).copies.map((c) => c.id)).toEqual([a])
    // Kopien werden in der Teile-Liste nur mit copies=1 gezeigt
    expect((await get<PartList>(headers, '/api/parts?q=hero')).total).toBe(1)
    expect((await get<PartList>(headers, '/api/parts?q=hero&copies=1')).total).toBe(2)
  })

  it('Größenkorrektur: Base mit Größe im Namen verrät falsche Einheit des ganzen Kits', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    // in cm gespeichert: 3,2 statt 32 mm usw.
    const id = await uploadKit(headers, {
      'base_32mm.stl': boxStl(3.2, 3.2, 0.3),
      'torso.stl': boxStl(2, 1.2, 2.5),
      'head.stl': boxStl(0.8, 0.8, 0.9),
    })
    const m = await kit(headers, id)
    for (const f of m.files) expect(f.tags).toContain('check size')
    const torso = byName(m, 'torso.stl')
    expect(torso.scaleFix).toMatchObject({ factor: 10, source: 'auto', toMm: 25 })
    // eigene Angabe schlägt die Schätzung und übersteht eine neue Auswertung
    await send(headers, 'PUT', '/api/scale', { items: [{ fileId: torso.id, factor: 1 }] })
    expect(byName(await kit(headers, id), 'torso.stl').scaleFix).toBeNull()
  })

  it('Teil bearbeiten: von Hand gesetzt bleibt, zurücksetzen holt die Erkennung zurück', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const other = await userWithCookie(ctx, 'bob')
    const id = await uploadKit(headers, { 'arm_left.stl': boxStl(5, 5, 15), 'x.stl': boxStl(1, 2, 3) })
    const arm = byName(await kit(headers, id), 'arm_left.stl')
    const denied = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/parts/${arm.id}`,
      headers: other.headers,
      payload: { part: 'Hand' },
    })
    expect(denied.statusCode).toBe(403)
    const { part } = await send<{ part: PartDetail }>(headers, 'PATCH', `/api/parts/${arm.id}`, {
      part: 'Hand',
      title: 'Linke Hand',
    })
    expect(part).toMatchObject({ part: 'Hand', title: 'Linke Hand', userEdited: true })
    const reset = await send<{ part: PartDetail }>(headers, 'POST', `/api/parts/${arm.id}/reset`)
    expect(reset.part).toMatchObject({ part: 'Arm', userEdited: false })
  })
})

describe('Katalog', () => {
  it('Teile filtern, Facetten, Kits nach Teil-Eigenschaften filtern', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    await uploadKit(headers, KIT, { title: 'Raptors', faction: 'Night Lords' })
    const heads = await get<PartList>(headers, '/api/parts?part=Head')
    expect(heads.items.map((p) => p.originalName.split('/').pop())).toEqual([
      'raptor_head_01.stl',
      'raptor_head_01_supported.stl',
    ])
    expect((await get<PartList>(headers, '/api/parts?part=Head&support=presupported')).total).toBe(1)
    expect((await get<PartList>(headers, '/api/parts?printable=1&q=preview')).total).toBe(0)
    expect((await get<PartList>(headers, '/api/parts?base=32 mm')).total).toBe(1)
    const sorted = await get<PartList>(headers, '/api/parts?sort=size&limit=1')
    expect(sorted.items[0]?.originalName).toContain('DO_NOT_PRINT')
    const facets = await get<{ parts: { value: string; count: number }[]; totals: { parts: number } }>(
      headers,
      '/api/models/facets',
    )
    expect(facets.parts.find((f) => f.value === 'Arm')?.count).toBe(5)
    expect(facets.totals.parts).toBe(11)
    expect((await get<{ total: number }>(headers, '/api/models?part=Wings')).total).toBe(0)
    expect((await get<{ total: number }>(headers, '/api/models?part=Arm')).total).toBe(1)
    expect((await get<{ total: number }>(headers, '/api/models?q=bolter')).total).toBe(1)
  })

  it('Markierungen mit den Regeln der Desktop-App, je Benutzer getrennt', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const bob = await userWithCookie(ctx, 'bob')
    const id = await uploadKit(headers, KIT)
    const torso = byName(await kit(headers, id), 'body_torso.stl')
    const mark = async (h: H, body: object) =>
      (await send<{ mark: unknown }>(h, 'PUT', '/api/marks', { fileId: torso.id, ...body })).mark
    expect(await mark(headers, { painted: true })).toMatchObject({ printed: true, painted: true, qty: 1 })
    expect(await mark(headers, { qty: 5 })).toMatchObject({ printed: true, qty: 5 })
    expect(await mark(headers, { qty: 0 })).toBeNull()
    expect(await mark(headers, { favourite: true, printed: true })).toMatchObject({ favourite: true, qty: 1 })
    expect(await mark(headers, { printed: false })).toMatchObject({
      favourite: true,
      printed: false,
      painted: false,
      qty: 0,
    })
    expect(byName(await kit(bob.headers, id), 'body_torso.stl').mark).toBeNull()
    expect((await get<PartList>(headers, '/api/parts?mine=favourite')).total).toBe(1)
    expect((await get<PartList>(bob.headers, '/api/parts?mine=favourite')).total).toBe(0)
    await mark(headers, { painted: true, qty: 3 })
    const army = await get<{ rows: { faction: string; copies: number; paintedCopies: number }[] }>(headers, '/api/army')
    expect(army.rows).toEqual([{ faction: 'Unbekannt', models: 1, copies: 3, painted: 1, paintedCopies: 3 }])
  })
})

describe('Druckliste, Exporte, Listen', () => {
  it('Druckliste und Export als ZIP mit print_job.txt und Größenkorrektur', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = await uploadKit(
      headers,
      { 'base_32mm.stl': boxStl(3.2, 3.2, 0.3), 'torso.stl': boxStl(2, 1.2, 2.5) },
      { title: 'Kit A' },
    )
    const m = await kit(headers, id)
    const ids = m.files.map((f) => f.id)
    expect((await send<{ added: number }>(headers, 'POST', '/api/printlist', { fileIds: ids })).added).toBe(2)
    expect((await send<{ added: number }>(headers, 'POST', '/api/printlist', { fileIds: ids })).added).toBe(0)
    expect((await get<{ items: PartSummary[] }>(headers, '/api/printlist')).items).toHaveLength(2)
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/export/print',
      headers,
      payload: { fileIds: ids, name: 'Mein Auftrag', fixScale: true },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-disposition']).toContain('Mein Auftrag.zip')
    const files = await unzip(res.rawPayload)
    expect([...files.keys()].sort()).toEqual(['Kit A/base_32mm.stl', 'Kit A/torso.stl', 'print_job.txt'])
    expect(files.get('print_job.txt')?.toString()).toContain('skaliert x10')
    // skaliert: 2 cm -> 20 mm
    const torso = files.get('Kit A/torso.stl') as Buffer
    expect(torso.readFloatLE(84 + 12 + 12)).toBeCloseTo(20) // zweiter Eckpunkt des ersten Dreiecks, x
    await send(headers, 'POST', '/api/printlist/remove', { fileIds: [ids[0]] })
    expect((await get<{ items: PartSummary[] }>(headers, '/api/printlist')).items).toHaveLength(1)
    await send(headers, 'DELETE', '/api/printlist')
    expect((await get<{ items: PartSummary[] }>(headers, '/api/printlist')).items).toHaveLength(0)
  })

  it('Listen speichern, laden, umbenennen, nur für mich', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const bob = await userWithCookie(ctx, 'bob')
    const id = await uploadKit(headers, KIT)
    const m = await kit(headers, id)
    const torso = byName(m, 'body_torso.stl')
    const head = byName(m, 'raptor_head_01.stl')
    const png = `data:image/png;base64,${PNG.toString('base64')}`
    const { id: listId } = await send<{ id: number }>(headers, 'POST', '/api/lists', {
      name: 'Mein Bash',
      kind: 'kitbash',
      items: [
        { fileId: torso.id, slot: 'body', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
        { fileId: head.id, slot: 'head' },
      ],
      extra: { camera: [1, 2, 3] },
      thumbnail: png,
    })
    const lists = await get<{ lists: { id: number; count: number; thumbUrl: string }[] }>(headers, '/api/lists')
    expect(lists.lists[0]).toMatchObject({ id: listId, count: 2 })
    expect((await ctx.app.inject({ url: lists.lists[0]?.thumbUrl as string, headers })).statusCode).toBe(200)
    const { list } = await get<{ list: { items: { fileId: number; slot: string }[]; extra: unknown } }>(
      headers,
      `/api/lists/${listId}`,
    )
    expect(list.items.map((i) => [i.fileId, i.slot])).toEqual([
      [torso.id, 'body'],
      [head.id, 'head'],
    ])
    expect(list.extra).toEqual({ camera: [1, 2, 3] })
    expect((await ctx.app.inject({ url: `/api/lists/${listId}`, headers: bob.headers })).statusCode).toBe(404)
    await send(headers, 'PATCH', `/api/lists/${listId}`, { name: 'Neuer Name' })
    await send(headers, 'DELETE', `/api/lists/${listId}`)
    expect((await get<{ lists: unknown[] }>(headers, '/api/lists')).lists).toHaveLength(0)
  })

  it('Kitbash-Export backt die Matrix, Squad-Export ordnet nach Mitglied', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = await uploadKit(headers, KIT)
    const m = await kit(headers, id)
    const torso = byName(m, 'body_torso.stl')
    const head = byName(m, 'raptor_head_01.stl')
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/export/kitbash',
      headers,
      payload: {
        name: 'Bash',
        parts: [
          { fileId: torso.id, slot: 'body', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
          { fileId: head.id, slot: 'head', matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1] },
        ],
      },
    })
    const files = await unzip(res.rawPayload)
    expect([...files.keys()].sort()).toEqual([
      'assembled.stl',
      'kitbash.txt',
      'parts/01 body body_torso.stl',
      'parts/02 head raptor_head_01.stl',
    ])
    expect(files.get('assembled.stl')?.readUInt32LE(80)).toBe(24)
    const squad = await ctx.app.inject({
      method: 'POST',
      url: '/api/export/squad',
      headers,
      payload: {
        name: 'Trupp',
        members: [{ label: 'Sergeant', fileIds: [torso.id, head.id], counts: { [head.id]: 2 } }],
      },
    })
    const sq = await unzip(squad.rawPayload)
    expect([...sq.keys()].sort()).toEqual(['Sergeant/body_torso.stl', 'Sergeant/raptor_head_01 x2.stl', 'squad.txt'])
  })
})

describe('Hobby', () => {
  it('Druck-Log: OK markiert als gedruckt und erledigt Fehldrucke', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = await uploadKit(headers, KIT)
    const torso = byName(await kit(headers, id), 'body_torso.stl')
    await send(headers, 'POST', '/api/log', {
      fileIds: [torso.id],
      result: 'failed',
      note: 'Supports zu dünn',
      date: '2026-12-01',
    })
    expect((await get<{ entries: unknown[] }>(headers, '/api/log?open=1')).entries).toHaveLength(1)
    await send(headers, 'POST', '/api/log', { fileIds: [torso.id], result: 'ok', resin: 'Grau' })
    expect((await get<{ entries: unknown[] }>(headers, '/api/log?open=1')).entries).toHaveLength(0)
    const { part } = await get<{ part: PartDetail }>(headers, `/api/parts/${torso.id}`)
    expect(part.mark).toMatchObject({ printed: true, qty: 1 })
    expect(part.log.map((l) => l.result)).toEqual(['ok', 'failed'])
  })

  it('Fotos, Rezepte mit Verknüpfung, Armeelisten, Gesucht mit Badge', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = await uploadKit(headers, KIT, { title: 'Raptors', faction: 'Night Lords' })
    const torso = byName(await kit(headers, id), 'body_torso.stl')
    // Foto
    const photo = await ctx.app.inject({
      method: 'POST',
      url: `/api/parts/${torso.id}/photos`,
      headers: { ...headers, 'content-type': 'image/png' },
      payload: PNG,
    })
    expect(photo.statusCode).toBe(200)
    const { part } = await get<{ part: PartDetail }>(headers, `/api/parts/${torso.id}`)
    expect(part.photos).toHaveLength(1)
    expect(part.photoUrl).toBe(part.photos[0]?.url)
    // Rezept
    const { id: rid } = await send<{ id: number }>(headers, 'POST', '/api/recipes', {
      name: 'Nachtblau',
      faction: 'Night Lords',
      paints: 'Kantor Blue',
    })
    await send(headers, 'PUT', '/api/recipe-links', { fileId: torso.id, recipeId: rid })
    const after = (await get<{ part: PartDetail }>(headers, `/api/parts/${torso.id}`)).part
    expect(after.recipe).toMatchObject({ linked: rid, faction: [{ id: rid, name: 'Nachtblau' }] })
    expect((await get<{ recipes: { models: number }[] }>(headers, '/api/recipes')).recipes[0]?.models).toBe(1)
    // Armeeliste: zählt gedruckte Torsos aus passenden Kits
    await send(headers, 'PUT', '/api/marks', { fileId: torso.id, qty: 4, painted: true })
    await send(headers, 'POST', '/api/rosters', {
      name: 'Night Lords 2000',
      units: [
        { role: 'Fast Attack', name: 'Raptors', want: 10 },
        { role: 'Heavy Support', name: 'Land Raider', want: 1 },
        { role: 'HQ', name: '', want: 1 },
      ],
    })
    const { rosters } = await get<{
      rosters: { units: { name: string; kits: number; have: number; painted: number }[] }[]
    }>(headers, '/api/rosters')
    expect(rosters[0]?.units).toEqual([
      { role: 'Fast Attack', name: 'Raptors', want: 10, kits: 1, have: 4, painted: 4 },
      { role: 'Heavy Support', name: 'Land Raider', want: 1, kits: 0, have: 0, painted: 0 },
    ])
    // Gesucht: neue passende Kits erhöhen das Badge, bis man nachsieht
    await send(headers, 'POST', '/api/wanted', { name: 'Warp Talons' })
    expect((await get<{ count: number }>(headers, '/api/wanted/badge')).count).toBe(0)
    await uploadKit(headers, { 'talon.stl': boxStl(5, 5, 5) }, { title: 'Warp Talons' })
    expect((await get<{ count: number }>(headers, '/api/wanted/badge')).count).toBe(1)
    await send(headers, 'POST', '/api/wanted/seen')
    expect((await get<{ count: number }>(headers, '/api/wanted/badge')).count).toBe(0)
  })

  it('Meldungen: Mitglied meldet, Admin übernimmt den Vorschlag', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    const id = await uploadKit(headers, KIT)
    const head = byName(await kit(headers, id), 'raptor_head_01.stl')
    await send(headers, 'POST', `/api/parts/${head.id}/flag`, { note: 'ist ein Helm', suggestedPart: 'Accessory' })
    expect((await get<PartList>(headers, '/api/parts?checked=flagged')).total).toBe(1)
    expect((await ctx.app.inject({ url: '/api/flags', headers })).statusCode).toBe(403)
    const { flags } = await get<{ flags: { id: number; file: PartSummary; suggestedPart: string }[] }>(
      admin.headers,
      '/api/flags',
    )
    expect(flags[0]).toMatchObject({ suggestedPart: 'Accessory', file: { id: head.id } })
    await send(admin.headers, 'POST', `/api/flags/${flags[0]?.id}/apply`)
    const fixed = (await get<{ part: PartDetail }>(headers, `/api/parts/${head.id}`)).part
    expect(fixed).toMatchObject({ part: 'Accessory', checked: true, flag: null })
  })

  it('Einstellungen je Benutzer', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    await send(headers, 'PUT', '/api/settings/planner', { value: { printer: 'm5' } })
    expect((await get<{ value: unknown }>(headers, '/api/settings/planner')).value).toEqual({ printer: 'm5' })
    expect((await ctx.app.inject({ url: '/api/settings/Böse Schlüssel', headers })).statusCode).toBe(400)
  })
})

describe('Baukasten', () => {
  it('Ähnliche, Vorschläge (Gegenstück), Zufall, Squad-Pool, Mesh-Varianten', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = await uploadKit(headers, KIT)
    const m = await kit(headers, id)
    const left = byName(m, 'arm_left_bolter.stl')
    const torso = byName(m, 'body_torso.stl')
    const sim = await get<{ items: (PartSummary & { score: number })[] }>(
      headers,
      `/api/parts/${left.id}/similar?limit=3`,
    )
    expect(sim.items).toHaveLength(3)
    expect(sim.items[0]?.originalName).toMatch(/arm_/)
    const sug = await get<{ items: (PartSummary & { why: string })[] }>(
      headers,
      `/api/builder/suggest?part=Arm&other=${left.id}&body=${torso.id}`,
    )
    expect(sug.items[0]).toMatchObject({ why: 'Passendes Gegenstück' })
    expect(sug.items[0]?.originalName).toContain('arm_right_bolter')
    const rnd = await get<{ part: PartSummary | null }>(headers, '/api/builder/random?part=Head')
    expect(rnd.part?.part).toBe('Head')
    const pool = await get<{ items: PartSummary[] }>(headers, `/api/builder/squad-pool?models=${id}`)
    expect(pool.items.some((p) => p.support === 'presupported')).toBe(false)
    expect(pool.items.some((p) => p.tags?.includes('do not print'))).toBe(false)
    const stl = await ctx.app.inject({ url: `/api/parts/${torso.id}/stl?lite=50000`, headers })
    expect(stl.statusCode).toBe(200)
    expect(stl.rawPayload.readUInt32LE(80)).toBe(12)
    const pieces = await ctx.app.inject({ url: `/api/parts/${torso.id}/pieces`, headers })
    expect(pieces.headers['x-pieces']).toBe('1')
    expect(pieces.rawPayload.length).toBe(24)
    const sockets = await get<{ sockets: unknown[] }>(headers, `/api/parts/${torso.id}/sockets`)
    expect(sockets.sockets.length).toBeGreaterThan(0)
  })
})

describe('Übernahme aus der Desktop-App', () => {
  it('catalog.db: Markierungen, Log, Listen, Rezepte, Armeelisten, Wünsche, Größen, Bearbeitungen', async () => {
    const { headers, user } = await userWithCookie(ctx, 'chef', 'admin')
    const id = await uploadKit(headers, KIT, { title: 'Raptors' })
    const m = await kit(headers, id)
    const torso = byName(m, 'body_torso.stl')
    const head = byName(m, 'raptor_head_01.stl')
    const { createHash } = await import('node:crypto')
    const sha1 = (b: Buffer) => createHash('sha1').update(b).digest('hex')
    const t1 = sha1(KIT['Raptors/body_torso.stl'])
    const h1 = sha1(KIT['Raptors/heads/raptor_head_01.stl'])
    const unknown = 'f'.repeat(40)
    const db = await buildTestCatalog([
      'create table marks(key text primary key, favourite int, printed int, painted int, qty int, note text, updated real)',
      `insert into marks values('${t1}',1,1,1,3,'schön',0),('${unknown}',1,0,0,0,null,0)`,
      'create table printlog(id integer primary key, key text, name text, kit text, date text, result text, resin text, settings text, note text, fixed int)',
      `insert into printlog values(1,'${t1}','body_torso.stl','Raptors','2026-11-02','ok','Grau',null,null,0)`,
      'create table lists(id integer primary key, name text, kind text, data text, updated real)',
      `insert into lists values(1,'Alt','kitbash','{"items":[{"key":"${t1}","slot":"body"},{"key":"${h1}","slot":"head"},{"key":"${unknown}"}],"extra":{"x":1}}',0)`,
      'create table recipes(id integer primary key, name text, faction text, paints text, steps text)',
      "insert into recipes values(7,'Rot','Blood Angels','Mephiston Red','')",
      'create table recipe_links(key text primary key, recipe_id int)',
      `insert into recipe_links values('${h1}',7)`,
      'create table rosters(id integer primary key, name text, faction text, units text)',
      `insert into rosters values(1,'Liste','NL','[{"role":"Troops","name":"Raptors","want":5}]')`,
      'create table wishes(id integer primary key, name text, note text, from_kit int)',
      "insert into wishes values(1,'Talons',null,0)",
      'create table user_edits(key text primary key, fields text)',
      `insert into user_edits values('${h1}','{"part":"Accessory","title":"Helm"}'),('kit:Raptors.zip','{"faction":"x"}')`,
      'create table scale_fixes(sha1 text primary key, factor real, why text, from_mm real, to_mm real)',
      `insert into scale_fixes values('${t1}',2,'Test',25,50)`,
      'create table user_scale(sha1 text primary key, factor real)',
      'create table settings(k text primary key, v text)',
      'create table flags(key text primary key, name text, kit text, part text, note text, suggested text, status text, created real, outcome text)',
      `insert into flags values('${h1}','raptor_head_01.stl','Raptors','Head','?',null,'open',0,null)`,
    ])
    const body = multipart({}, [{ field: 'file', name: 'catalog.db', data: db }])
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/desktop-import',
      headers: { ...headers, ...body.headers },
      payload: body.payload,
    })
    expect(res.statusCode, res.body).toBe(200)
    expect(json<{ result: object }>(res).result).toMatchObject({
      marks: 1,
      log: 1,
      lists: 1,
      recipes: 1,
      rosters: 1,
      wanted: 1,
      scaleFixes: 1,
      edits: 1,
      flags: 1,
      unmatched: 1,
    })
    const t = (await get<{ part: PartDetail }>(headers, `/api/parts/${torso.id}`)).part
    expect(t.mark).toEqual({ favourite: true, printed: true, painted: true, qty: 3, note: 'schön' })
    expect(t.log).toHaveLength(1)
    expect(t.scaleFix).toMatchObject({ factor: 2 })
    const h = (await get<{ part: PartDetail }>(headers, `/api/parts/${head.id}`)).part
    expect(h).toMatchObject({ part: 'Accessory', title: 'Helm', userEdited: true })
    expect(h.recipe.linked).not.toBeNull()
    const lists = await get<{ lists: { id: number; count: number }[] }>(headers, '/api/lists')
    const list = await get<{ list: { items: { fileId: number; slot: string }[] } }>(
      headers,
      `/api/lists/${lists.lists[0]?.id}`,
    )
    expect(list.list.items.map((i) => i.slot)).toEqual(['body', 'head'])
    // zweiter Lauf verdoppelt nichts
    const again = multipart({}, [{ field: 'file', name: 'catalog.db', data: db }])
    await ctx.app.inject({
      method: 'POST',
      url: '/api/admin/desktop-import',
      headers: { ...headers, ...again.headers },
      payload: again.payload,
    })
    expect((await get<{ lists: unknown[] }>(headers, '/api/lists')).lists).toHaveLength(1)
    expect((await get<{ entries: unknown[] }>(headers, '/api/log')).entries).toHaveLength(1)
    void user
  })
})

describe('Bibliothek importieren', () => {
  let lib: string
  beforeAll(async () => {
    lib = await mkdtemp(path.join(tmpdir(), '3dino-lib-'))
    await mkdir(path.join(lib, 'Night Lords', 'Lose'), { recursive: true })
    await writeFile(path.join(lib, 'Night Lords', 'Raptors.zip'), await zip(KIT))
    await mkdir(path.join(lib, '_duplicates'), { recursive: true })
    await writeFile(path.join(lib, '_duplicates', 'Raptors (1).zip'), await zip(KIT))
    await writeFile(path.join(lib, 'Night Lords', 'Lose', 'helm_a.stl'), boxStl(8, 8, 9))
    await writeFile(path.join(lib, 'Night Lords', 'Lose', 'helm_b.stl'), boxStl(8, 8, 10))
    await writeFile(path.join(lib, 'Night Lords', 'Lose', 'helm.png'), PNG)
  })
  afterAll(async () => {
    await rm(lib, { recursive: true, force: true })
  })

  it('Archive und lose Dateien werden Kits, Kopien übersprungen, zweiter Lauf ändert nichts', async () => {
    const { user, headers } = await userWithCookie(ctx, 'chef', 'admin')
    const importer = new LibraryImporter(ctx.db, ctx.app.storage, ctx.app.log, {
      maxEntries: 100,
      maxEntryBytes: 10 << 20,
      maxTotalBytes: 100 << 20,
    })
    const first = await importer.run(lib, user, () => undefined)
    expect(first).toMatchObject({ total: 3, added: 2, copies: 1, errors: [] })
    await processAll(ctx)
    const kits = await get<{ items: { title: string; folder: string; meshCount: number; imageCount: number }[] }>(
      headers,
      '/api/models?sort=name',
    )
    expect(kits.items.map((k) => [k.title, k.folder, k.meshCount, k.imageCount])).toEqual([
      ['Lose', 'Night Lords', 2, 1],
      ['Raptors', 'Night Lords', 11, 1],
    ])
    const second = await new LibraryImporter(ctx.db, ctx.app.storage, ctx.app.log, {
      maxEntries: 100,
      maxEntryBytes: 10 << 20,
      maxTotalBytes: 100 << 20,
    }).run(lib, user, () => undefined)
    expect(second).toMatchObject({ added: 0, updated: 0, skipped: 2, copies: 1 })
    // Admin-Übersicht
    const admin = await get<{ summary: { done: number; copies: number } }>(headers, '/api/admin/library')
    expect(admin.summary).toMatchObject({ done: 2, copies: 1 })
  })
})
