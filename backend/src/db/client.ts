import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import * as schema from './schema.ts'

export type Db = NodePgDatabase<typeof schema> & { $client: pg.Pool }

/** Eine Verbindung (Pool) zur Datenbank. Wird einmal beim Start erzeugt und an die App übergeben. */
export function createDb(url: string): Db {
  const pool = new pg.Pool({ connectionString: url, max: 10 })
  return drizzle(pool, { schema }) as Db
}
