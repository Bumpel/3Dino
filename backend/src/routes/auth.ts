import { loginSchema, passwordChangeSchema, profileUpdateSchema } from '@3dino/shared'
import { eq } from 'drizzle-orm'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { dummyPasswordHash, verifyPassword } from '../auth/password.ts'
import { createSession, deleteSession, SESSION_COOKIE } from '../auth/sessions.ts'
import { users } from '../db/schema.ts'
import { AppError, BadRequestError } from '../errors.ts'
import { findUserRowByUsername, getUser, setPassword, toUser, updateUser } from '../services/users.ts'

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: app.config.cookieSecure,
    path: '/',
  }

  app.post('/api/auth/login', { schema: { body: loginSchema } }, async (request, reply) => {
    const { username, password } = request.body
    const keys = [`ip:${request.ip}`, `user:${username}`]
    const wait = app.loginThrottle.retryAfter(keys)
    if (wait > 0) {
      reply.header('Retry-After', String(wait))
      throw new AppError(
        429,
        'TOO_MANY_ATTEMPTS',
        `Zu viele Fehlversuche. Bitte in ${Math.ceil(wait / 60)} Minuten erneut versuchen.`,
      )
    }
    const row = await findUserRowByUsername(app.db, username)
    // Auch ohne Benutzer einmal prüfen: Die Antwortzeit verrät dann nicht, ob es den Namen gibt.
    const ok = await verifyPassword(row?.passwordHash ?? (await dummyPasswordHash()), password)
    if (!row?.passwordHash || !ok || !row.isActive) {
      app.loginThrottle.fail(keys)
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Benutzername oder Passwort stimmt nicht.')
    }
    app.loginThrottle.succeed(keys)
    const token = await createSession(app.db, row.id, app.config.sessionDays, request.headers['user-agent'])
    reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: app.config.sessionDays * 86_400 })
    return { user: toUser({ ...row, lastLoginAt: new Date() }) }
  })

  app.post('/api/auth/logout', { onRequest: app.requireUser }, async (request, reply) => {
    await deleteSession(app.db, request.sessionId)
    reply.clearCookie(SESSION_COOKIE, cookieOptions)
    return { ok: true }
  })

  app.get('/api/auth/me', { onRequest: app.requireUser }, async (request) => {
    return { user: request.user }
  })

  app.patch('/api/auth/me', { onRequest: app.requireUser, schema: { body: profileUpdateSchema } }, async (request) => {
    // Nur Anzeigename und E-Mail: Rolle und Status kann man sich nicht selbst geben (das Schema kennt sie nicht).
    return { user: await updateUser(app.db, request.user.id, request.body) }
  })

  app.post(
    '/api/auth/password',
    { onRequest: app.requireUser, schema: { body: passwordChangeSchema } },
    async (request) => {
      const [row] = await app.db.select().from(users).where(eq(users.id, request.user.id))
      if (!row?.passwordHash || !(await verifyPassword(row.passwordHash, request.body.currentPassword))) {
        throw new BadRequestError('Das bisherige Passwort stimmt nicht.', 'WRONG_PASSWORD')
      }
      await setPassword(app.db, request.user.id, request.body.newPassword, request.sessionId)
      return { user: await getUser(app.db, request.user.id) }
    },
  )
}
