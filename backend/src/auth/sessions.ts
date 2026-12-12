import { createHash, randomBytes } from 'node:crypto'
import type { User } from '@3dino/shared'
import { and, eq, gt, lt, ne } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { sessions, users } from '../db/schema.ts'
import { toUser, type UserRow } from '../services/users.ts'

export const SESSION_COOKIE = 'session'

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function createSession(db: Db, userId: number, days: number, userAgent?: string): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + days * 86_400_000),
    userAgent: userAgent?.slice(0, 300) ?? null,
  })
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, userId))
  // abgelaufene Sessions bei Gelegenheit aufräumen
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()))
  return token
}

export interface SessionInfo {
  sessionId: string
  user: User
}

/** Sucht die Session zum Token. Nur gültig, wenn nicht abgelaufen und der Benutzer aktiv ist. */
export async function validateSession(db: Db, token: string | undefined): Promise<SessionInfo | null> {
  if (!token) return null
  const id = hashToken(token)
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date()), eq(users.isActive, true)))
  return row ? { sessionId: id, user: toUser(row.user as UserRow) } : null
}

export async function deleteSession(db: Db, sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId))
}

/** Alle Sessions eines Benutzers beenden, optional außer der aktuellen. */
export async function deleteUserSessions(db: Db, userId: number, exceptSessionId?: string): Promise<void> {
  await db
    .delete(sessions)
    .where(
      exceptSessionId
        ? and(eq(sessions.userId, userId), ne(sessions.id, exceptSessionId))
        : eq(sessions.userId, userId),
    )
}
