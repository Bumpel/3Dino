import type { GroupMember } from '@3dino/shared'
import { and, count, eq, ne } from 'drizzle-orm'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { documents, models, wishlistItems } from '../db/schema.ts'
import { listUsers } from '../services/users.ts'

export const groupRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/api/group', { onRequest: app.requireUser }, async () => {
    const db = app.db
    // Drei kleine gruppierte Abfragen statt Unterabfragen je Zeile; zusammengeführt wird in TypeScript.
    const [members, modelCounts, documentCounts, wishCounts] = await Promise.all([
      listUsers(db),
      db.select({ id: models.ownerId, n: count() }).from(models).groupBy(models.ownerId),
      db.select({ id: documents.uploadedBy, n: count() }).from(documents).groupBy(documents.uploadedBy),
      db
        .select({ id: wishlistItems.userId, n: count() })
        .from(wishlistItems)
        .where(and(eq(wishlistItems.bought, false), ne(wishlistItems.category, 'links')))
        .groupBy(wishlistItems.userId),
    ])
    const lookup = (rows: { id: number; n: number }[]) => new Map(rows.map((r) => [r.id, r.n]))
    const [m, d, w] = [lookup(modelCounts), lookup(documentCounts), lookup(wishCounts)]
    const result: GroupMember[] = members.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      models: m.get(u.id) ?? 0,
      documents: d.get(u.id) ?? 0,
      openWishes: w.get(u.id) ?? 0,
    }))
    return { members: result }
  })
}
