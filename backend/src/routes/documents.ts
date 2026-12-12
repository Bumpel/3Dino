import { documentUpdateSchema } from '@3dino/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { BadRequestError } from '../errors.ts'
import {
  createDocuments,
  deleteDocument,
  getDocument,
  getDocumentRow,
  listDocuments,
  type StoredDocumentFile,
  storeDocumentFile,
  updateDocument,
} from '../services/documents.ts'
import { sendStoredFile } from './files.ts'
import { readMultipart, translateSizeError } from './multipart.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })
const metaSchema = z.object({
  folder: z.string().max(200).optional(),
  title: z.string().max(200).optional(),
  description: z.string().max(4000).optional(),
})

export const documentRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireUser)

  app.get(
    '/api/documents',
    { schema: { querystring: z.object({ q: z.string().max(200).optional() }) } },
    async (request) => ({
      documents: await listDocuments(app.db, request.user, request.query.q),
    }),
  )

  app.post('/api/documents', async (request, reply) => {
    const stored: StoredDocumentFile[] = []
    const max = app.config.maxUploadBytes
    try {
      const fields = await readMultipart(request, async (file) => {
        stored.push(await storeDocumentFile(app.storage, file.filename, file.file, max))
      })
      if (!stored.length) throw new BadRequestError('Bitte mindestens eine Datei mitschicken (Feld "file").')
      const meta = metaSchema.parse(fields)
      const created = await createDocuments(app.db, stored, meta, request.user)
      return reply.code(201).send({ documents: created })
    } catch (error) {
      await Promise.all(stored.map((f) => app.storage.delete(f.storageKey)))
      throw translateSizeError(error, max)
    }
  })

  app.get('/api/documents/:id', { schema: { params: idParams } }, async (request) => ({
    document: await getDocument(app.db, request.params.id, request.user),
  }))

  app.get('/api/documents/:id/file', { schema: { params: idParams } }, async (request, reply) => {
    return sendStoredFile(reply, app.storage, await getDocumentRow(app.db, request.params.id), { cacheSeconds: 3600 })
  })

  app.get('/api/documents/:id/download', { schema: { params: idParams } }, async (request, reply) => {
    return sendStoredFile(reply, app.storage, await getDocumentRow(app.db, request.params.id), { download: true })
  })

  app.patch('/api/documents/:id', { schema: { params: idParams, body: documentUpdateSchema } }, async (request) => ({
    document: await updateDocument(app.db, request.params.id, request.body, request.user),
  }))

  app.delete('/api/documents/:id', { schema: { params: idParams } }, async (request) => {
    await deleteDocument(app.db, app.storage, request.params.id, request.user)
    return { ok: true }
  })
}
