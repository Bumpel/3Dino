import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import yazl from 'yazl'
import { cubeStl, cubeTextStl, json, multipart, PNG, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp({ maxZipEntries: 3 })
type Detail = {
  id: number
  title: string
  canEdit: boolean
  previewUrl: string | null
  totalVolumeMl: number | null
  files: {
    id: number
    originalName: string
    size: { x: number } | null
    volumeMm3: number | null
    analysisError: string | null
    triangles: number | null
  }[]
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

async function upload(
  headers: { cookie: string },
  files: { name: string; data: Buffer }[],
  fields: Record<string, string> = {},
  url = '/api/models',
) {
  const body = multipart(
    fields,
    files.map((f) => ({ field: 'files', ...f })),
  )
  return ctx.app.inject({ method: 'POST', url, headers: { ...headers, ...body.headers }, payload: body.payload })
}

const detail = async (headers: { cookie: string }, id: number) =>
  json<{ model: Detail }>(await ctx.app.inject({ url: `/api/models/${id}`, headers })).model
const stored = async () => {
  try {
    return await readdir(path.join(ctx.filesDir, 'models', 'files'))
  } catch {
    return []
  }
}

describe('Modelle hochladen', () => {
  it('STL wird ausgewertet, Titel kommt aus dem Dateinamen', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const res = await upload(headers, [{ name: 'Night_Lords-Raptor.stl', data: cubeStl(10) }], {
      faction: 'Night Lords',
      tags: 'Sprung, Test, Test',
    })
    expect(res.statusCode).toBe(201)
    const model = await detail(headers, json<{ id: number }>(res).id)
    expect(model.title).toBe('Night Lords Raptor')
    expect(model.files[0]).toMatchObject({ triangles: 12, size: { x: 10, y: 10, z: 10 }, volumeMm3: 1000 })
    expect(model.totalVolumeMl).toBe(1)
    expect(model.canEdit).toBe(true)
  })

  it('kaputte STL: Upload klappt, Auswertung meldet den Fehler', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const res = await upload(headers, [{ name: 'kaputt.stl', data: Buffer.alloc(201, 7) }], { title: 'Kaputt' })
    expect(res.statusCode).toBe(201)
    expect(json<{ warnings: string[] }>(res).warnings).toHaveLength(1)
    expect((await detail(headers, json<{ id: number }>(res).id)).files[0]?.analysisError).toBeTruthy()
  })

  it('ZIP wird sicher ausgepackt (auch "../"-Pfade), Müll ignoriert', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    // yazl verweigert "../" im Namen: erst "xx/xx/" schreiben und dann in den fertigen Bytes ersetzen (gleiche Länge)
    const raw = await zip({
      'Kit/koerper.stl': cubeStl(5),
      'xx/xx/ausbruch.stl': cubeTextStl(3),
      '__MACOSX/Kit/._koerper.stl': Buffer.from('x'),
      'liesmich.txt': Buffer.from('nicht nötig'),
      'Kit/bild.png': PNG,
    })
    const data = Buffer.from(raw.toString('latin1').replaceAll('xx/xx/ausbruch', '../../ausbruch'), 'latin1')
    const res = await upload(headers, [{ name: 'kit.zip', data }], { title: 'Kit' })
    expect(res.statusCode).toBe(201)
    const model = await detail(headers, json<{ id: number }>(res).id)
    expect(model.files.map((f) => f.originalName).sort()).toEqual(['Kit/bild.png', 'Kit/koerper.stl', 'ausbruch.stl'])
    expect(model.previewUrl).toMatch(/^\/api\/files\/\d+$/)
    // Regression: Zähler in der Liste (Unterabfrage mit Bezug auf das Modell)
    const listed = json<{ items: { meshCount: number; imageCount: number }[] }>(
      await ctx.app.inject({ url: '/api/models', headers }),
    )
    expect(listed.items[0]).toMatchObject({ meshCount: 2, imageCount: 1 })
    expect(await stored()).toHaveLength(3) // alles in models/files, nichts außerhalb
  })

  it('ZIP mit zu vielen Dateien oder ohne Modelle wird abgelehnt', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const many = await zip({ 'a.stl': cubeStl(), 'b.stl': cubeStl(), 'c.stl': cubeStl(), 'd.stl': cubeStl() })
    expect((await upload(headers, [{ name: 'viele.zip', data: many }])).statusCode).toBe(400)
    const empty = await zip({ 'liesmich.txt': Buffer.from('x') })
    expect((await upload(headers, [{ name: 'leer.zip', data: empty }])).statusCode).toBe(400)
    expect((await upload(headers, [{ name: 'kein.zip', data: Buffer.from('PK nix') }])).statusCode).toBe(400)
    expect(await stored()).toEqual([])
  })

  it('eine verbotene Datei verhindert den ganzen Upload', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const res = await upload(headers, [
      { name: 'gut.stl', data: cubeStl() },
      { name: 'boese.exe', data: Buffer.from('MZ') },
    ])
    expect(res.statusCode).toBe(400)
    expect(await stored()).toEqual([])
    expect(json<{ total: number }>(await ctx.app.inject({ url: '/api/models', headers })).total).toBe(0)
  })
})

describe('Modelle suchen und verwalten', () => {
  it('Suche (auch mit % und _), Filter, Paging, Facetten', async () => {
    const { headers, user } = await userWithCookie(ctx, 'anna')
    await upload(headers, [{ name: 'raptor_body.stl', data: cubeStl() }], {
      title: 'Raptor 100%',
      faction: 'Night Lords',
      tags: 'Sprungmodul',
    })
    await upload(headers, [{ name: 'boy.stl', data: cubeStl() }], { title: 'Ork Boy', faction: 'Orks' })
    await upload(headers, [{ name: 'baum.stl', data: cubeStl() }], { title: 'Baum' })
    const list = async (q: string) =>
      json<{ total: number; items: { title: string }[] }>(await ctx.app.inject({ url: `/api/models?${q}`, headers }))
    expect((await list('q=sprung')).total).toBe(1)
    expect((await list('q=raptor_body')).total).toBe(1)
    expect((await list('q=100%25')).total).toBe(1)
    expect((await list('q=_')).total).toBe(1)
    expect((await list('faction=Orks')).items[0]?.title).toBe('Ork Boy')
    expect((await list('faction=(none)')).items[0]?.title).toBe('Baum')
    expect((await list(`owner=${user.id}&sort=name&limit=2&offset=2`)).items.map((i) => i.title)).toEqual([
      'Raptor 100%',
    ])
    const facets = json<{ factions: { value: string; count: number }[]; total: number }>(
      await ctx.app.inject({ url: '/api/models/facets', headers }),
    )
    expect(facets.total).toBe(3)
    expect(facets.factions).toHaveLength(2)
  })

  it('nur Besitzer oder Admin dürfen ändern und löschen; Löschen entfernt die Dateien', async () => {
    const anna = await userWithCookie(ctx, 'anna')
    const bert = await userWithCookie(ctx, 'bert')
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    const id = json<{ id: number }>(await upload(anna.headers, [{ name: 'a.stl', data: cubeStl() }])).id
    expect((await detail(bert.headers, id)).canEdit).toBe(false)
    expect(
      (
        await ctx.app.inject({
          method: 'PATCH',
          url: `/api/models/${id}`,
          headers: bert.headers,
          payload: { title: 'X' },
        })
      ).statusCode,
    ).toBe(403)
    expect(
      (await upload(bert.headers, [{ name: 'b.stl', data: cubeStl() }], {}, `/api/models/${id}/files`)).statusCode,
    ).toBe(403)
    expect(
      (
        await ctx.app.inject({
          method: 'PUT',
          url: `/api/models/${id}/thumbnail`,
          headers: { ...bert.headers, 'content-type': 'image/png' },
          payload: PNG,
        })
      ).statusCode,
    ).toBe(403)
    const patched = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/models/${id}`,
      headers: admin.headers,
      payload: { title: 'Neu', tags: ['a', 'b'] },
    })
    expect(json<{ model: { title: string; tags: string[] } }>(patched).model).toMatchObject({
      title: 'Neu',
      tags: ['a', 'b'],
    })
    await upload(anna.headers, [{ name: 'b.stl', data: cubeStl() }], {}, `/api/models/${id}/files`)
    const files = (await detail(anna.headers, id)).files
    expect(files).toHaveLength(2)
    await ctx.app.inject({ method: 'DELETE', url: `/api/models/${id}/files/${files[0]?.id}`, headers: anna.headers })
    expect(await stored()).toHaveLength(1)
    expect(
      (await ctx.app.inject({ method: 'DELETE', url: `/api/models/${id}`, headers: anna.headers })).statusCode,
    ).toBe(200)
    expect(await stored()).toEqual([])
  })

  it('Vorschaubild setzen, abrufen und prüfen', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = json<{ id: number }>(await upload(headers, [{ name: 'a.stl', data: cubeStl() }])).id
    const gif = await ctx.app.inject({
      method: 'PUT',
      url: `/api/models/${id}/thumbnail`,
      headers: { ...headers, 'content-type': 'image/png' },
      payload: Buffer.from('GIF89a'),
    })
    expect(gif.statusCode).toBe(400)
    const ok = await ctx.app.inject({
      method: 'PUT',
      url: `/api/models/${id}/thumbnail`,
      headers: { ...headers, 'content-type': 'image/png' },
      payload: PNG,
    })
    const url = json<{ model: Detail }>(ok).model.previewUrl
    expect(url).toMatch(/^\/api\/models\/\d+\/thumbnail\?v=/)
    const img = await ctx.app.inject({ url: url ?? '', headers })
    expect(img.headers['content-type']).toBe('image/png')
    expect(img.rawPayload.equals(PNG)).toBe(true)
  })

  it('Dateien ausliefern, mit Download-Namen', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const id = json<{ id: number }>(await upload(headers, [{ name: 'Würfel.stl', data: cubeStl() }])).id
    const fileId = (await detail(headers, id)).files[0]?.id
    const view = await ctx.app.inject({ url: `/api/files/${fileId}`, headers })
    expect(view.headers['content-type']).toBe('model/stl')
    expect(view.rawPayload.equals(cubeStl())).toBe(true)
    const dl = await ctx.app.inject({ url: `/api/files/${fileId}?download=1`, headers })
    expect(dl.headers['content-disposition']).toContain("filename*=UTF-8''W%C3%BCrfel.stl")
  })
})
