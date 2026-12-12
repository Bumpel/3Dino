import { existsSync, readFileSync } from 'node:fs'

/** TEST_DATABASE_URL aus der Umgebung oder aus backend/.env */
export function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL
  const envFile = new URL('../.env', import.meta.url)
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8')
      .split('\n')
      .find((l) => l.startsWith('TEST_DATABASE_URL='))
    if (line) return line.slice('TEST_DATABASE_URL='.length).trim()
  }
  return 'postgres://dino:dino@localhost:5432/dino_test'
}
