import type { Role, User, UserCreate, UserUpdate } from '@3dino/shared'
import { userCreateSchema, userUpdateSchema } from '@3dino/shared'
import { and, asc, eq, ne, sql } from 'drizzle-orm'
import { checkPasswordRules, hashPassword } from '../auth/password.ts'
import { deleteUserSessions } from '../auth/sessions.ts'
import type { Db } from '../db/client.ts'
import { users } from '../db/schema.ts'
import { BadRequestError, ConflictError, NotFoundError } from '../errors.ts'

export type UserRow = typeof users.$inferSelect

/** Datenbankzeile -> API-Objekt. Der Passwort-Hash wird hier absichtlich weggelassen. */
export function toUser(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    email: row.email,
    role: row.role,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  }
}

export async function listUsers(db: Db, { includeInactive = false } = {}): Promise<User[]> {
  const rows = await db
    .select()
    .from(users)
    .where(includeInactive ? undefined : eq(users.isActive, true))
    .orderBy(asc(sql`lower(${users.displayName})`))
  return rows.map(toUser)
}

export async function getUser(db: Db, id: number): Promise<User> {
  const [row] = await db.select().from(users).where(eq(users.id, id))
  if (!row) throw new NotFoundError('Benutzer nicht gefunden.')
  return toUser(row)
}

export async function findUserRowByUsername(db: Db, username: string): Promise<UserRow | undefined> {
  const [row] = await db.select().from(users).where(eq(users.username, username.trim().toLowerCase()))
  return row
}

export function assertPasswordRules(password: string): void {
  const problems = checkPasswordRules(password)
  if (problems.length) {
    throw new BadRequestError(
      `Das Passwort erfüllt die Regeln nicht: ${problems.join(', ')}.`,
      'WEAK_PASSWORD',
      problems.map((message) => ({ path: 'password', message })),
    )
  }
}

export async function createUser(db: Db, input: UserCreate): Promise<User> {
  const data = userCreateSchema.parse(input)
  assertPasswordRules(data.password)
  if (await findUserRowByUsername(db, data.username)) {
    throw new ConflictError('USERNAME_TAKEN', `Den Benutzernamen „${data.username}“ gibt es schon.`)
  }
  const [row] = await db
    .insert(users)
    .values({
      username: data.username,
      displayName: data.displayName,
      email: data.email,
      role: data.role,
      passwordHash: await hashPassword(data.password),
    })
    .returning()
  if (!row) throw new Error('Benutzer wurde nicht angelegt')
  return toUser(row)
}

async function countOtherActiveAdmins(db: Db, userId: number): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.isActive, true), ne(users.id, userId)))
  return row?.n ?? 0
}

export async function updateUser(db: Db, id: number, input: UserUpdate): Promise<User> {
  const data = userUpdateSchema.parse(input)
  const current = await getUser(db, id)
  const nextRole: Role = data.role ?? current.role
  const nextActive = data.isActive ?? current.isActive
  // Es muss immer ein aktiver Admin übrig bleiben, sonst kann niemand mehr verwalten.
  if (current.role === 'admin' && current.isActive && (nextRole !== 'admin' || !nextActive)) {
    if ((await countOtherActiveAdmins(db, id)) === 0) {
      throw new ConflictError('LAST_ADMIN', 'Das ist der letzte aktive Admin. Mach zuerst jemand anderen zum Admin.')
    }
  }
  const [row] = await db
    .update(users)
    .set({
      ...(data.displayName !== undefined && { displayName: data.displayName }),
      ...(data.email !== undefined && { email: data.email }),
      role: nextRole,
      isActive: nextActive,
    })
    .where(eq(users.id, id))
    .returning()
  if (!row) throw new NotFoundError('Benutzer nicht gefunden.')
  if (!nextActive) await deleteUserSessions(db, id) // Deaktivieren meldet sofort ab
  return toUser(row)
}

/** Setzt ein neues Passwort und beendet alle Sessions des Benutzers (außer optional der aktuellen). */
export async function setPassword(db: Db, id: number, password: string, keepSessionId?: string): Promise<void> {
  assertPasswordRules(password)
  const [row] = await db
    .update(users)
    .set({ passwordHash: await hashPassword(password) })
    .where(eq(users.id, id))
    .returning({ id: users.id })
  if (!row) throw new NotFoundError('Benutzer nicht gefunden.')
  await deleteUserSessions(db, id, keepSessionId)
}

export async function countUsers(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users)
  return row?.n ?? 0
}
