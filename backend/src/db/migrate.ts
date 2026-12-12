import { fileURLToPath } from 'node:url'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { loadConfig } from '../config.ts'
import { createDb, type Db } from './client.ts'

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url))

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR })
}

// Direkt aufgerufen (npm run db:migrate, Docker-Start): Migrationen anwenden und beenden.
if (import.meta.main) {
  const db = createDb(loadConfig().databaseUrl)
  await runMigrations(db)
  console.log('Datenbank ist auf dem neuesten Stand.')
  await db.$client.end()
}
