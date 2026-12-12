import { wishImportSchema, wishItemInputSchema, wishItemUpdateSchema } from '@3dino/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  createItem,
  deleteItem,
  exportItems,
  formatExport,
  getHistory,
  getItem,
  getOwnItemRow,
  getWishlist,
  importItems,
  updateItem,
} from '../services/wishlist.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })
const ownerParams = z.object({ userId: z.union([z.literal('me'), z.coerce.number().int().positive()]) })

export const wishlistRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireUser)

  app.get('/api/wishlists/:userId', { schema: { params: ownerParams } }, async (request) => {
    const ownerId = request.params.userId === 'me' ? request.user.id : request.params.userId
    return getWishlist(app.db, app.config, ownerId, request.user)
  })

  app.post('/api/wishlist/items', { schema: { body: wishItemInputSchema } }, async (request, reply) => {
    const row = await createItem(app.db, request.user.id, request.body)
    return reply.code(201).send({ item: await getItem(app.db, app.config, row.id) })
  })

  app.patch(
    '/api/wishlist/items/:id',
    { schema: { params: idParams, body: z.record(z.string(), z.unknown()) } },
    async (request) => {
      // Body erst hier mit dem Update-Schema prüfen: so wissen wir, welche Felder wirklich mitgeschickt wurden.
      const row = await getOwnItemRow(app.db, request.params.id, request.user)
      wishItemUpdateSchema.parse(request.body) // wirft bei ungültigen Feldern -> 400
      await updateItem(app.db, row, request.body)
      return { item: await getItem(app.db, app.config, row.id) }
    },
  )

  app.delete('/api/wishlist/items/:id', { schema: { params: idParams } }, async (request) => {
    await getOwnItemRow(app.db, request.params.id, request.user)
    await deleteItem(app.db, request.params.id)
    return { ok: true }
  })

  app.get('/api/wishlist/items/:id/history', { schema: { params: idParams } }, async (request) => ({
    history: await getHistory(app.db, request.params.id),
  }))

  app.post('/api/wishlist/items/:id/check', { schema: { params: idParams } }, async (request) => {
    const row = await getOwnItemRow(app.db, request.params.id, request.user)
    const run = await app.prices.run({ trigger: 'item', startedBy: request.user.id, itemIds: [row.id] })
    return { log: run.log, item: await getItem(app.db, app.config, row.id) }
  })

  app.post('/api/wishlist/check', async (request, reply) => {
    app.prices.start({ trigger: 'user', startedBy: request.user.id, userId: request.user.id })
    return reply.code(202).send({ started: true })
  })

  app.post('/api/wishlist/import', { schema: { body: wishImportSchema } }, async (request) =>
    importItems(app.db, request.user.id, request.body.items, request.body.replace),
  )

  app.get('/api/wishlist/export', async (request, reply) => {
    const name = `wunschliste-${request.user.username}-${new Date().toISOString().slice(0, 10)}.json`
    return reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${name}"`)
      .send(formatExport(await exportItems(app.db, request.user.id)))
  })
}
