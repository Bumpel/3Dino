/**
 * Alle Einstellungen kommen aus Umgebungsvariablen (lokal aus backend/.env, in Docker aus compose.yaml).
 * Vorlage mit Erklärungen: backend/.env.example
 */
export interface Config {
  databaseUrl: string
  host: string
  port: number
  logLevel: string
  /** true, sobald die Seite über HTTPS läuft: Cookies werden dann nur verschlüsselt verschickt */
  cookieSecure: boolean
  sessionDays: number
  /** Zusätzlich erlaubte Origins für ändernde Anfragen (die eigene Adresse ist immer erlaubt) */
  allowedOrigins: string[]
  /** hinter nginx/Caddy: echte IP aus X-Forwarded-For übernehmen */
  trustProxy: boolean
  filesDir: string
  maxUploadBytes: number
  maxZipEntries: number
  priceCheckHours: number
  priceCheckDelayMs: number
  priceCheckTimeoutMs: number
  pageScraperDir: string | null
  shopConfigDir: string
  nodeBin: string
  /** Neue Dateien im Hintergrund auswerten (Tests schalten das ab und rufen runUntilIdle selbst auf) */
  processFiles: boolean
  /** Wie viele Worker-Threads für Vorschaubilder (Standard: Kerne - 1, höchstens 4) */
  meshWorkers: number | undefined
  /** Ordner mit der bestehenden Modell-Bibliothek (nur lesen), für den Import. null = kein Import */
  libraryDir: string | null
}

type Env = Record<string, string | undefined>

function required(env: Env, name: string): string {
  const value = env[name]
  if (!value) throw new Error(`Umgebungsvariable ${name} fehlt (Vorlage: backend/.env.example)`)
  return value
}

function number(env: Env, name: string, fallback: number): number {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value)) throw new Error(`Umgebungsvariable ${name} muss eine Zahl sein, nicht "${raw}"`)
  return value
}

function bool(env: Env, name: string, fallback: boolean): boolean {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  return ['1', 'true', 'yes', 'ja', 'on'].includes(raw.toLowerCase())
}

function list(env: Env, name: string): string[] {
  return (env[name] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function loadConfig(env: Env = process.env): Config {
  return {
    databaseUrl: required(env, 'DATABASE_URL'),
    host: env.HOST ?? '127.0.0.1',
    port: number(env, 'PORT', 3000),
    logLevel: env.LOG_LEVEL ?? 'info',
    cookieSecure: bool(env, 'COOKIE_SECURE', false),
    sessionDays: number(env, 'SESSION_DAYS', 30),
    allowedOrigins: list(env, 'ALLOWED_ORIGINS'),
    trustProxy: bool(env, 'TRUST_PROXY', false),
    filesDir: env.FILES_DIR ?? './data/files',
    maxUploadBytes: number(env, 'MAX_UPLOAD_MB', 500) * 1024 * 1024,
    maxZipEntries: number(env, 'MAX_ZIP_ENTRIES', 500),
    priceCheckHours: number(env, 'PRICE_CHECK_HOURS', 12),
    priceCheckDelayMs: number(env, 'PRICE_CHECK_DELAY_MS', 1500),
    priceCheckTimeoutMs: number(env, 'PRICE_CHECK_TIMEOUT_MS', 20000),
    pageScraperDir: env.PAGE_SCRAPER_DIR || null,
    shopConfigDir: env.SHOP_CONFIG_DIR ?? './shop-configs',
    nodeBin: env.NODE_BIN ?? process.execPath,
    processFiles: bool(env, 'PROCESS_FILES', true),
    meshWorkers: env.MESH_WORKERS ? number(env, 'MESH_WORKERS', 2) : undefined,
    libraryDir: env.LIBRARY_DIR || null,
  }
}
