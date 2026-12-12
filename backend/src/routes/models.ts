import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { modelListQuerySchema, modelUpdateSchema } from '@3dino/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { BadRequestError, NotFoundError } from '../errors.ts'
import {
  addFiles,
  assertCanEditModel,
  createModel,
  deleteModel,
  deleteModelFile,
  FORMAT_CONTENT_TYPES,
  getFileRow,
  getModel,
  getThumbnailKey,
  listModels,
  modelFacets,
  type StoredModelFile,
  setThumbnail,
  storeUpload,
  updateModel,
} from '../services/models.ts'
import { detectImage } from '../storage/filetypes.ts'
import { sendStoredFile } from './files.ts'
import { readMultipart, translateSizeError } from './multipart.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })
const fileParams = z.object({ id: z.coerce.number().int().positive(), fileId: z.coerce.number().int().positive() })
const metaFields = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  faction: z.string().optional(),
  category: z.string().optional(),
  scale: z.string().optional(),
  tags: z.string().optional(),
  unit: z.string().optional(),
  utype: z.string().optional(),
  era: z.string().optional(),
  armour: z.string().optional(),
})
const THUMBNAIL_MAX = 3 * 1024 * 1024

export const modelRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireUser)

  // Vorschaubilder kommen als rohes Bild im Body (PUT mit Content-Type image/png usw.)
  app.addContentTypeParser(
    ['image/png', 'image/jpeg', 'image/webp'],
    { parseAs: 'buffer', bodyLimit: THUMBNAIL_MAX },
    (_request, body, done) => done(null, body),
  )

  const limits = () => ({
    maxEntries: app.config.maxZipEntries,
    maxEntryBytes: app.config.maxUploadBytes,
    maxTotalBytes: app.config.maxUploadBytes * 4,
  })

  /** Liest einen Upload; bei einem Fehler werden alle schon gespeicherten Dateien wieder gelöscht. */
  async function receiveFiles(request: Parameters<typeof readMultipart>[0]) {
    const stored: StoredModelFile[] = []
    try {
      const fields = await readMultipart(request, (file) =>
        storeUpload(app.storage, file.filename, file.file, limits(), (f) => stored.push(f)),
      )
      if (!stored.length) throw new BadRequestError('Bitte mindestens eine Datei mitschicken (Feld "files").')
      return { fields, stored }
    } catch (error) {
      await Promise.all(stored.map((f) => app.storage.delete(f.storageKey)))
      throw translateSizeError(error, app.config.maxUploadBytes)
    }
  }

  const warningsOf = (files: StoredModelFile[]) =>
    files.filter((f) => f.analysisError).map((f) => `${f.originalName}: ${f.analysisError}`)

  app.get('/api/models', { schema: { querystring: modelListQuerySchema } }, async (request) =>
    listModels(app.db, request.query, request.user),
  )

  app.get('/api/models/facets', async (request) => modelFacets(app.db, request.user))

  /** Nach einem Upload: Auswertung im Hintergrund anstoßen */
  const processLater = () => {
    if (app.config.processFiles) app.processor.kick()
  }

  app.post('/api/models', async (request, reply) => {
    const { fields, stored } = await receiveFiles(request)
    try {
      const id = await createModel(app.db, request.user, metaFields.parse(fields), stored)
      processLater()
      return reply.code(201).send({ id, files: stored.length, warnings: warningsOf(stored) })
    } catch (error) {
      await Promise.all(stored.map((f) => app.storage.delete(f.storageKey)))
      throw error
    }
  })

  app.get('/api/models/:id', { schema: { params: idParams } }, async (request) => ({
    model: await getModel(app.db, request.params.id, request.user),
  }))

  app.patch('/api/models/:id', { schema: { params: idParams, body: modelUpdateSchema } }, async (request) => {
    await updateModel(app.db, request.params.id, request.body, request.user)
    return { model: await getModel(app.db, request.params.id, request.user) }
  })

  app.delete('/api/models/:id', { schema: { params: idParams } }, async (request) => {
    await deleteModel(app.db, app.storage, request.params.id, request.user)
    return { ok: true }
  })

  app.post('/api/models/:id/files', { schema: { params: idParams } }, async (request) => {
    await assertCanEditModel(app.db, request.params.id, request.user) // vor dem Upload prüfen
    const { stored } = await receiveFiles(request)
    await addFiles(app.db, request.params.id, stored)
    processLater()
    return { files: stored.length, warnings: warningsOf(stored) }
  })

  app.delete('/api/models/:id/files/:fileId', { schema: { params: fileParams } }, async (request) => {
    await deleteModelFile(app.db, app.storage, request.params.id, request.params.fileId, request.user)
    return { ok: true }
  })

  app.put('/api/models/:id/thumbnail', { schema: { params: idParams } }, async (request) => {
    await assertCanEditModel(app.db, request.params.id, request.user)
    const body = request.body
    const image = Buffer.isBuffer(body) ? detectImage(body) : null
    if (!Buffer.isBuffer(body) || !image)
      throw new BadRequestError('Vorschaubild muss ein PNG, JPEG oder WebP sein.', 'UNSUPPORTED_FILE')
    const key = `models/thumbs/${randomUUID()}.${image.format}`
    await app.storage.save(key, Readable.from([body]), THUMBNAIL_MAX)
    await setThumbnail(app.db, app.storage, request.params.id, key, request.user)
    return { model: await getModel(app.db, request.params.id, request.user) }
  })

  app.delete('/api/models/:id/thumbnail', { schema: { params: idParams } }, async (request) => {
    await setThumbnail(app.db, app.storage, request.params.id, null, request.user)
    return { ok: true }
  })

  app.get('/api/models/:id/thumbnail', { schema: { params: idParams } }, async (request, reply) => {
    const key = await getThumbnailKey(app.db, request.params.id)
    if (!key) throw new NotFoundError('Dieses Modell hat noch kein Vorschaubild.')
    const ext = key.split('.').pop() ?? 'png'
    return sendStoredFile(
      reply,
      app.storage,
      { storageKey: key, contentType: FORMAT_CONTENT_TYPES[ext] ?? 'image/png', originalName: `vorschau.${ext}` },
      { cacheSeconds: 31_536_000 }, // die Adresse enthält ?v=…, ein neues Bild hat also eine neue Adresse
    )
  })

  app.get(
    '/api/files/:id',
    { schema: { params: idParams, querystring: z.object({ download: z.string().optional() }) } },
    async (request, reply) => {
      const file = await getFileRow(app.db, request.params.id)
      return sendStoredFile(
        reply,
        app.storage,
        { ...file, contentType: FORMAT_CONTENT_TYPES[file.format] ?? 'application/octet-stream' },
        { download: request.query.download === '1', cacheSeconds: 86_400 },
      )
    },
  )
}
