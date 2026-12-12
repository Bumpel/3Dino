import { passwordResetSchema, userCreateSchema, userUpdateSchema } from '@3dino/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { createUser, listUsers, setPassword, updateUser } from '../services/users.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })

/** Benutzerverwaltung: nur für Admins. */
export const userRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireAdmin)

  app.get('/api/users', async () => ({ users: await listUsers(app.db, { includeInactive: true }) }))

  app.post('/api/users', { schema: { body: userCreateSchema } }, async (request, reply) => {
    const user = await createUser(app.db, request.body)
    return reply.code(201).send({ user })
  })

  app.patch('/api/users/:id', { schema: { params: idParams, body: userUpdateSchema } }, async (request) => {
    return { user: await updateUser(app.db, request.params.id, request.body) }
  })

  app.post('/api/users/:id/password', { schema: { params: idParams, body: passwordResetSchema } }, async (request) => {
    await setPassword(app.db, request.params.id, request.body.password)
    return { ok: true }
  })
}
