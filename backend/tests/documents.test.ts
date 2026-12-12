import { readdir } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { json, multipart, PDF, PNG, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp({ maxUploadBytes: 2000 })
type Doc = { id: number; title: string; folder: string; canEdit: boolean; contentType: string }

async function upload(
  headers: { cookie: string },
  files: { name: string; data: Buffer }[],
  fields: Record<string, string> = {},
) {
  const body = multipart(
    fields,
    files.map((f) => ({ field: 'file', ...f })),
  )
  return ctx.app.inject({
    method: 'POST',
    url: '/api/documents',
    headers: { ...headers, ...body.headers },
    payload: body.payload,
  })
}

const storedFiles = async () => {
  try {
    return await readdir(path.join(ctx.filesDir, 'documents'))
  } catch {
    return []
  }
}

describe('Dokumente', () => {
  it('PDF hochladen, auflisten, ansehen, herunterladen', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const res = await upload(headers, [{ name: 'Night_Lords_Statsheet.pdf', data: PDF }], {
      folder: ' Fraktionen // Night Lords ',
    })
    expect(res.statusCode).toBe(201)
    const [doc] = json<{ documents: Doc[] }>(res).documents
    expect(doc).toMatchObject({
      title: 'Night Lords Statsheet',
      folder: 'Fraktionen/Night Lords',
      contentType: 'application/pdf',
    })
    const list = json<{ documents: Doc[] }>(await ctx.app.inject({ url: '/api/documents?q=night', headers }))
    expect(list.documents).toHaveLength(1)
    const file = await ctx.app.inject({ url: `/api/documents/${doc?.id}/file`, headers })
    expect(file.headers['content-type']).toBe('application/pdf')
    expect(file.headers['content-disposition']).toMatch(/^inline/)
    expect(file.rawPayload.equals(PDF)).toBe(true)
    const dl = await ctx.app.inject({ url: `/api/documents/${doc?.id}/download`, headers })
    expect(dl.headers['content-disposition']).toMatch(/^attachment.*Night_Lords_Statsheet\.pdf/)
  })

  it('mehrere Dateien auf einmal, eigener Titel nur bei einer Datei', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const res = await upload(
      headers,
      [
        { name: 'a.pdf', data: PDF },
        { name: 'b.png', data: PNG },
      ],
      { title: 'Ignoriert' },
    )
    expect(json<{ documents: Doc[] }>(res).documents.map((d) => d.title)).toEqual(['a', 'b'])
  })

  it('falscher Typ, getarnte Datei und zu große Datei werden abgelehnt, nichts bleibt liegen', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const exe = await upload(headers, [{ name: 'virus.exe', data: Buffer.from('MZ') }])
    expect(json<{ error: { code: string } }>(exe).error.code).toBe('UNSUPPORTED_FILE')
    const fake = await upload(headers, [
      { name: 'a.pdf', data: PDF },
      { name: 'virus.pdf', data: Buffer.from('MZ\0\0') },
    ])
    expect(fake.statusCode).toBe(400)
    const big = await upload(headers, [{ name: 'gross.pdf', data: Buffer.concat([PDF, Buffer.alloc(3000)]) }])
    expect(big.statusCode).toBe(413)
    expect(await storedFiles()).toEqual([])
    expect(json<{ documents: Doc[] }>(await ctx.app.inject({ url: '/api/documents', headers })).documents).toEqual([])
  })

  it('ändern und löschen nur durch Uploader oder Admin', async () => {
    const anna = await userWithCookie(ctx, 'anna')
    const bert = await userWithCookie(ctx, 'bert')
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    const [doc] = json<{ documents: Doc[] }>(await upload(anna.headers, [{ name: 'regeln.pdf', data: PDF }])).documents
    const view = json<{ document: Doc }>(
      await ctx.app.inject({ url: `/api/documents/${doc?.id}`, headers: bert.headers }),
    )
    expect(view.document.canEdit).toBe(false)
    expect(
      (await ctx.app.inject({ method: 'DELETE', url: `/api/documents/${doc?.id}`, headers: bert.headers })).statusCode,
    ).toBe(403)
    const patched = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/documents/${doc?.id}`,
      headers: admin.headers,
      payload: { title: 'Regelwerk', folder: 'Regeln' },
    })
    expect(json<{ document: Doc }>(patched).document).toMatchObject({ title: 'Regelwerk', folder: 'Regeln' })
    expect(await storedFiles()).toHaveLength(1)
    expect(
      (await ctx.app.inject({ method: 'DELETE', url: `/api/documents/${doc?.id}`, headers: anna.headers })).statusCode,
    ).toBe(200)
    expect(await storedFiles()).toEqual([])
  })
})
