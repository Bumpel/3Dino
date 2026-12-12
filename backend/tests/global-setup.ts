import pg from 'pg'
import { createDb } from '../src/db/client.ts'
import { runMigrations } from '../src/db/migrate.ts'
import { testDatabaseUrl } from './env.ts'

/** Legt die Test-Datenbank an (falls nötig) und bringt sie auf den neuesten Stand. */
export default async function setup(): Promise<void> {
  const url = new URL(testDatabaseUrl())
  const name = url.pathname.slice(1)
  if (!/test/.test(name))
    throw new Error(`TEST_DATABASE_URL muss auf eine Test-Datenbank zeigen (Name mit "test"), nicht auf "${name}"`)
  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString() })
  await admin.connect()
  const exists = await admin.query('select 1 from pg_database where datname = $1', [name])
  if (!exists.rowCount) await admin.query(`create database "${name.replace(/"/g, '')}"`)
  await admin.end()
  const db = createDb(url.toString())
  await runMigrations(db)
  await db.$client.end()
}
