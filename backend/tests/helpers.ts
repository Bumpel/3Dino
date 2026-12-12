import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { User } from '@3dino/shared'
import { sql } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach } from 'vitest'
import { buildApp } from '../src/app.ts'
import { type Config, loadConfig } from '../src/config.ts'
import { createDb, type Db } from '../src/db/client.ts'
import type { HttpGet, HttpResponse } from '../src/prices/http.ts'
import { createUser } from '../src/services/users.ts'
import { LocalFileStorage } from '../src/storage/local.ts'
import { testDatabaseUrl } from './env.ts'

export const PASSWORD = 'richtig-langes-passwort'

/** Ein gefälschtes Internet für die Preisprüfung: URL-Anfang -> Antwort (oder Fehler) */
export class FakeHttp {
  pages = new Map<string, HttpResponse | Error>()
  calls: string[] = []
  delayMs = 0
  get: HttpGet = async (url) => {
    this.calls.push(url)
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs))
    for (const [prefix, answer] of this.pages) {
      if (url.startsWith(prefix)) {
        if (answer instanceof Error) throw answer
        return answer
      }
    }
    throw new Error(`Unerwartete Anfrage im Test: ${url}`)
  }
  json(prefix: string, body: unknown): void {
    this.pages.set(prefix, { status: 200, contentType: 'application/json', text: JSON.stringify(body) })
  }
  html(prefix: string, text: string): void {
    this.pages.set(prefix, { status: 200, contentType: 'text/html', text })
  }
}

export interface TestContext {
  app: FastifyInstance
  db: Db
  config: Config
  http: FakeHttp
  filesDir: string
}

/**
 * Richtet für eine Testdatei eine App mit Test-Datenbank und Temp-Ordner ein.
 * Vor jedem Test werden alle Tabellen geleert.
 */
export function setupTestApp(overrides: Partial<Config> = {}): TestContext {
  const ctx = {} as TestContext
  beforeAll(async () => {
    ctx.filesDir = await mkdtemp(path.join(tmpdir(), '3dino-test-'))
    ctx.config = {
      ...loadConfig({ DATABASE_URL: testDatabaseUrl() }),
      filesDir: ctx.filesDir,
      priceCheckHours: 0,
      priceCheckDelayMs: 0,
      shopConfigDir: path.join(ctx.filesDir, 'shop-configs'),
      processFiles: false,
      meshWorkers: 1,
      ...overrides,
    }
    ctx.db = createDb(ctx.config.databaseUrl)
    ctx.http = new FakeHttp()
    ctx.app = buildApp({
      config: ctx.config,
      db: ctx.db,
      storage: new LocalFileStorage(ctx.filesDir),
      httpGet: ctx.http.get,
      logger: false,
    })
    await ctx.app.ready()
  })
  beforeEach(async () => {
    await ctx.db.execute(
      sql`truncate users, sessions, documents, models, model_files, wishlist_items, price_history, price_runs, app_info,
        scale_fixes, similar_vectors, library_sources restart identity cascade`,
    )
    ctx.app.loginThrottle.reset()
    for (const entry of await readdir(ctx.filesDir)) {
      if (entry !== 'shop-configs') await rm(path.join(ctx.filesDir, entry), { recursive: true, force: true })
    }
    ctx.http.pages.clear()
    ctx.http.delayMs = 0
    ctx.http.calls = []
  })
  afterAll(async () => {
    await ctx.app.close()
    await ctx.db.$client.end()
    await rm(ctx.filesDir, { recursive: true, force: true })
  })
  return ctx
}

export async function makeUser(db: Db, username: string, role: 'admin' | 'user' = 'user'): Promise<User> {
  return createUser(db, { username, displayName: username.toUpperCase(), role, password: PASSWORD })
}

/** Meldet einen Benutzer an und gibt den Cookie-Header für weitere Anfragen zurück */
export async function login(app: FastifyInstance, username: string, password = PASSWORD): Promise<{ cookie: string }> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } })
  if (res.statusCode !== 200) throw new Error(`Login fehlgeschlagen: ${res.body}`)
  const cookie = res.cookies.find((c) => c.name === 'session')
  if (!cookie) throw new Error('Kein Session-Cookie')
  return { cookie: `session=${cookie.value}` }
}

export async function userWithCookie(ctx: TestContext, username: string, role: 'admin' | 'user' = 'user') {
  const user = await makeUser(ctx.db, username, role)
  return { user, headers: await login(ctx.app, username) }
}

export const json = <T>(res: LightMyRequestResponse) => res.json() as T

/** Wartet, bis alle hochgeladenen Dateien ausgewertet sind (im Test läuft das nicht von selbst) */
export const processAll = (ctx: TestContext) => ctx.app.processor.runUntilIdle()

/** Baut einen multipart-Body von Hand (Felder und Dateien) */
export function multipart(fields: Record<string, string>, files: { field: string; name: string; data: Buffer }[]) {
  const boundary = `----3dino${Math.random().toString(16).slice(2)}`
  const parts: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  }
  for (const f of files) {
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      f.data,
      Buffer.from('\r\n'),
    )
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`))
  return { payload: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

/** Binäre STL eines Würfels mit Kantenlänge a (12 Dreiecke, Volumen a³) */
export function cubeStl(a = 10, headerCount?: number): Buffer {
  const v = [
    [0, 0, 0],
    [a, 0, 0],
    [a, a, 0],
    [0, a, 0],
    [0, 0, a],
    [a, 0, a],
    [a, a, a],
    [0, a, a],
  ] as const
  const faces = [
    [0, 2, 1],
    [0, 3, 2],
    [4, 5, 6],
    [4, 6, 7],
    [0, 1, 5],
    [0, 5, 4],
    [1, 2, 6],
    [1, 6, 5],
    [2, 3, 7],
    [2, 7, 6],
    [3, 0, 4],
    [3, 4, 7],
  ]
  const buf = Buffer.alloc(84 + faces.length * 50)
  buf.writeUInt32LE(headerCount ?? faces.length, 80)
  faces.forEach((f, i) => {
    const o = 84 + i * 50
    f.forEach((idx, k) => {
      const p = v[idx] ?? [0, 0, 0]
      buf.writeFloatLE(p[0], o + 12 + k * 12)
      buf.writeFloatLE(p[1], o + 16 + k * 12)
      buf.writeFloatLE(p[2], o + 20 + k * 12)
    })
  })
  return buf
}

/** Dieselbe Geometrie als Text-STL */
export function cubeTextStl(a = 10): Buffer {
  const bin = cubeStl(a)
  let text = 'solid wuerfel\n'
  for (let i = 0; i < 12; i++) {
    const o = 84 + i * 50
    text += ' facet normal 0 0 0\n  outer loop\n'
    for (let k = 0; k < 3; k++) {
      text += `   vertex ${bin.readFloatLE(o + 12 + k * 12)} ${bin.readFloatLE(o + 16 + k * 12)} ${bin.readFloatLE(o + 20 + k * 12)}\n`
    }
    text += '  endloop\n endfacet\n'
  }
  return Buffer.from(`${text}endsolid wuerfel\n`)
}

export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n')
