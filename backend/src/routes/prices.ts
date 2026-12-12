import { lookupSchema } from '@3dino/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { NotFoundError } from '../errors.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })

export const priceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/api/prices/status', { onRequest: app.requireUser }, async () => app.prices.status())

  app.post('/api/wishlist/lookup', { onRequest: app.requireUser, schema: { body: lookupSchema } }, async (request) =>
    app.prices.lookup(request.body.url),
  )

  app.get('/api/admin/price-runs', { onRequest: app.requireAdmin }, async () => ({ runs: await app.prices.listRuns() }))

  app.get(
    '/api/admin/price-runs/:id',
    { onRequest: app.requireAdmin, schema: { params: idParams } },
    async (request) => {
      const run = await app.prices.getRun(request.params.id)
      if (!run) throw new NotFoundError('Prüflauf nicht gefunden.')
      return { run }
    },
  )

  app.post('/api/admin/price-check', { onRequest: app.requireAdmin }, async (request, reply) => {
    app.prices.start({ trigger: 'manual', startedBy: request.user.id })
    return reply.code(202).send({ started: true })
  })
}
