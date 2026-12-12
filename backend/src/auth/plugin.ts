import type { User } from '@3dino/shared'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import fp from 'fastify-plugin'
import { ForbiddenError, UnauthenticatedError } from '../errors.ts'
import { SESSION_COOKIE, validateSession } from './sessions.ts'

declare module 'fastify' {
  interface FastifyRequest {
    /** Der angemeldete Benutzer. Nur in Routen mit `onRequest: app.requireUser` (oder requireAdmin) gesetzt. */
    user: User
    sessionId: string
  }
  interface FastifyInstance {
    requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
    requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

/**
 * Stellt `app.requireUser` und `app.requireAdmin` bereit. Jede geschützte Route bzw. jedes geschützte
 * Plugin hängt sie als onRequest-Hook ein (vor der Validierung: ohne Anmeldung gibt es 401, nicht 400). Wer nicht angemeldet ist, bekommt 401, wer kein Admin ist 403.
 */
export const authPlugin = fp(async (app: FastifyInstance) => {
  app.decorateRequest('user', null as unknown as User)
  app.decorateRequest('sessionId', '')

  app.decorate('requireUser', async (request: FastifyRequest) => {
    const session = await validateSession(app.db, request.cookies[SESSION_COOKIE])
    if (!session) throw new UnauthenticatedError()
    request.user = session.user
    request.sessionId = session.sessionId
  })

  app.decorate('requireAdmin', async (request: FastifyRequest, reply: FastifyReply) => {
    await app.requireUser(request, reply)
    if (request.user.role !== 'admin') throw new ForbiddenError('Nur für Admins.')
  })
})
