import { sql } from 'drizzle-orm'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/api/health', async (_request, reply) => {
    try {
      await app.db.execute(sql`select 1`)
      return { status: 'ok', db: 'ok' }
    } catch (error) {
      app.log.error(error, 'Datenbank nicht erreichbar')
      return reply.code(503).send({ status: 'error', db: 'error' })
    }
  })
}
