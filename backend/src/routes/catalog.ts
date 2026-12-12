/**
 * Katalog-API: Teile auflisten, Details, bearbeiten, markieren, melden, Größe festlegen,
 * gerenderte Bilder und Mesh-Varianten (leichter, Stücke, Andockflächen) ausliefern.
 */
import { Readable } from 'node:stream'
import { flagInputSchema, markInputSchema, partListQuerySchema, partUpdateSchema, userScaleSchema } from '@3dino/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { modelFiles } from '../db/schema.ts'
import { BadRequestError, NotFoundError } from '../errors.ts'
import { partDetail } from '../services/builder.ts'
import { listParts, partIds } from '../services/catalog.ts'
import { flagFile, listFlags, resolveFlag, setMark, setUserScale, unflagFile } from '../services/hobby.ts'
import { assertCanEditModel, getFileRow, resetPart, updatePart } from '../services/models.ts'
import { readStored, renderKey } from '../services/processing.ts'
import { sendStoredFile } from './files.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })
const shaParams = z.object({
  sha: z.string().regex(/^[0-9a-f]{64}$/),
  name: z.enum(['thumb.png', 'sheet.png', 'view.stl']),
})
const LITE_TARGETS = [50_000, 100_000, 200_000, 400_000] as const

export const catalogRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireUser)

  app.get('/api/parts', { schema: { querystring: partListQuerySchema } }, async (request) =>
    listParts(app.db, request.user.id, request.query),
  )

  /** nur IDs, z. B. für "Alle zur Druckliste" */
  app.get('/api/parts/ids', { schema: { querystring: partListQuerySchema } }, async (request) => ({
    ids: await partIds(app.db, request.user.id, request.query),
  }))

  app.get('/api/parts/:id', { schema: { params: idParams } }, async (request) => ({
    part: await partDetail(app.db, request.user, request.params.id),
  }))

  app.patch('/api/parts/:id', { schema: { params: idParams, body: partUpdateSchema } }, async (request) => {
    await updatePart(app.db, request.params.id, request.body, request.user)
    return { part: await partDetail(app.db, request.user, request.params.id) }
  })

  app.post('/api/parts/:id/reset', { schema: { params: idParams } }, async (request) => {
    await resetPart(app.db, request.params.id, request.user)
    return { part: await partDetail(app.db, request.user, request.params.id) }
  })

  // ── Markierungen ──
  app.put('/api/marks', { schema: { body: markInputSchema } }, async (request) => ({
    mark: await setMark(app.db, request.user, request.body),
  }))

  // ── Meldungen ──
  app.post('/api/parts/:id/flag', { schema: { params: idParams, body: flagInputSchema } }, async (request) => {
    await flagFile(app.db, request.user, request.params.id, request.body)
    return { ok: true }
  })
  app.delete('/api/parts/:id/flag', { schema: { params: idParams } }, async (request) => {
    await unflagFile(app.db, request.user, request.params.id)
    return { ok: true }
  })
  app.get(
    '/api/flags',
    {
      onRequest: app.requireAdmin,
      schema: { querystring: z.object({ status: z.enum(['open', 'all']).default('open') }) },
    },
    async (request) => ({ flags: await listFlags(app.db, request.user, request.query.status) }),
  )
  app.post(
    '/api/flags/:id/:action',
    {
      onRequest: app.requireAdmin,
      schema: { params: z.object({ id: z.coerce.number().int().positive(), action: z.enum(['apply', 'dismiss']) }) },
    },
    async (request) => {
      await resolveFlag(app.db, request.params.id, request.params.action)
      return { ok: true }
    },
  )

  // ── Größe von Hand (mehrere Teile eines Kits ändern sich zusammen) ──
  app.put('/api/scale', { schema: { body: userScaleSchema } }, async (request) => {
    const ids = request.body.items.map((i) => i.fileId)
    const rows = await app.db
      .selectDistinct({ modelId: modelFiles.modelId })
      .from(modelFiles)
      .where(inArray(modelFiles.id, ids))
    for (const r of rows) await assertCanEditModel(app.db, r.modelId, request.user)
    await setUserScale(app.db, request.body.items)
    return { ok: true }
  })

  // ── Gerenderte Bilder (gleiche Datei = gleiche Bilder; Adresse ändert sich nie) ──
  app.get('/api/renders/:sha/:name', { schema: { params: shaParams } }, async (request, reply) => {
    const { sha, name } = request.params
    const key = renderKey(sha, name)
    if (!(await app.storage.exists(key))) throw new NotFoundError('Dieses Bild gibt es (noch) nicht.')
    // nur ausliefern, wenn es die Datei noch gibt
    const [f] = await app.db.select({ id: modelFiles.id }).from(modelFiles).where(eq(modelFiles.sha256, sha)).limit(1)
    if (!f) throw new NotFoundError('Datei nicht gefunden.')
    return sendStoredFile(
      reply,
      app.storage,
      {
        storageKey: key,
        contentType: name.endsWith('.png') ? 'image/png' : 'model/stl',
        originalName: name,
        sizeBytes: await app.storage.size(key),
      },
      { cacheSeconds: 31_536_000 },
    )
  })

  /** Datei als (leichtere) STL für Szenen mit vielen Teilen. lite=0: volle Auflösung, immer als STL */
  app.get(
    '/api/parts/:id/stl',
    { schema: { params: idParams, querystring: z.object({ lite: z.coerce.number().int().default(0) }) } },
    async (request, reply) => {
      const f = await getFileRow(app.db, request.params.id)
      if (f.kind !== 'mesh' && f.kind !== 'slicer') throw new BadRequestError('Diese Datei hat kein 3D-Modell.')
      const lite = request.query.lite
      if (lite && !(LITE_TARGETS as readonly number[]).includes(lite))
        throw new BadRequestError('lite: 50000, 100000, 200000 oder 400000')
      const key = renderKey(f.sha256, lite ? `lite-${lite}.stl` : 'full.stl')
      if (!(await app.storage.exists(key))) {
        if (f.kind === 'slicer' && f.viewKey && !lite) {
          return sendStoredFile(reply, app.storage, {
            storageKey: f.viewKey,
            contentType: 'model/stl',
            originalName: 'model.stl',
          })
        }
        const data = await readStored(app.storage, f.storageKey)
        const stl = await app.processor.meshPool.stl(
          data,
          lite ? { op: 'lite', format: f.format, target: lite } : { op: 'stl', format: f.format },
        )
        await app.storage.save(key, Readable.from([stl]))
      }
      return sendStoredFile(
        reply,
        app.storage,
        {
          storageKey: key,
          contentType: 'model/stl',
          originalName: 'model.stl',
          sizeBytes: await app.storage.size(key),
        },
        { cacheSeconds: 86_400 },
      )
    },
  )

  /** Stück-Nummer je Dreieck (Uint16, größtes Stück = 0), für "Stücke einfärben" im Viewer */
  app.get('/api/parts/:id/pieces', { schema: { params: idParams } }, async (request, reply) => {
    const f = await getFileRow(app.db, request.params.id)
    if (f.kind !== 'mesh' && f.kind !== 'slicer') throw new BadRequestError('Diese Datei hat kein 3D-Modell.')
    const key = renderKey(f.sha256, 'pieces.bin')
    let raw: Buffer
    if (await app.storage.exists(key)) raw = await readStored(app.storage, key)
    else {
      const { labels, count } = await app.processor.meshPool.pieces(
        await readStored(app.storage, f.storageKey),
        f.format,
      )
      const head = Buffer.alloc(4)
      head.writeUInt32LE(count)
      raw = Buffer.concat([head, Buffer.from(labels.buffer, labels.byteOffset, labels.byteLength)])
      await app.storage.save(key, Readable.from([raw]))
    }
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('X-Pieces', String(raw.readUInt32LE(0)))
      .header('Cache-Control', 'private, max-age=86400')
      .send(raw.subarray(4))
  })

  /** Verbindungsflächen (Mitte, Normale, Radius) für "Andocken" im Kitbash */
  const socketCache = new Map<string, unknown>()
  app.get('/api/parts/:id/sockets', { schema: { params: idParams } }, async (request) => {
    const f = await getFileRow(app.db, request.params.id)
    if (f.kind !== 'mesh' && f.kind !== 'slicer') throw new BadRequestError('Diese Datei hat kein 3D-Modell.')
    if (!socketCache.has(f.sha256)) {
      if (socketCache.size > 2000) socketCache.clear()
      socketCache.set(
        f.sha256,
        await app.processor.meshPool.sockets(await readStored(app.storage, f.storageKey), f.format),
      )
    }
    return { sockets: socketCache.get(f.sha256) }
  })

  /** Auswertung erneut versuchen (z. B. nach einem Fehler) – nur wer das Kit ändern darf */
  app.post('/api/parts/:id/reprocess', { schema: { params: idParams } }, async (request) => {
    const f = await getFileRow(app.db, request.params.id)
    await assertCanEditModel(app.db, f.modelId, request.user)
    await app.db
      .update(modelFiles)
      .set({ renderState: 'pending', analysisError: null })
      .where(and(eq(modelFiles.sha256, f.sha256), eq(modelFiles.kind, f.kind)))
    if (app.config.processFiles) app.processor.kick()
    return { ok: true }
  })
}
