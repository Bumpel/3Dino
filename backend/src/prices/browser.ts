import { execFile } from 'node:child_process'
import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { currencyFromText, parsePrice } from '@3dino/shared'
import type { Config } from '../config.ts'
import { NoPriceFoundError, type Offer } from './types.ts'

const run = promisify(execFile)

const FIELDS = {
  price: ['preis', 'price', 'betrag'],
  name: ['name', 'titel', 'title', 'produkt'],
  stock: ['lager', 'lagerstand', 'verfuegbarkeit', 'verfügbarkeit', 'stock', 'availability'],
  currency: ['waehrung', 'währung', 'currency'],
} as const
const OUT_WORDS = [
  'ausverkauft',
  'nicht verfügbar',
  'nicht lieferbar',
  'nicht auf lager',
  'vergriffen',
  'sold out',
  'out of stock',
  'unavailable',
]
const IN_WORDS = [
  'auf lager',
  'lieferbar',
  'verfügbar',
  'sofort',
  'in stock',
  'available',
  'in den warenkorb',
  'add to cart',
]

type Row = Record<string, unknown>

function pick(row: Row, kind: keyof typeof FIELDS): string | null {
  for (const [key, value] of Object.entries(row)) {
    if ((FIELDS[kind] as readonly string[]).includes(key.trim().toLowerCase())) {
      return Array.isArray(value) ? value.join(' ') : value === null || value === undefined ? null : String(value)
    }
  }
  return null
}

/** Eine Zeile aus page-scraper -> Angebot (Preistext parsen, Währung am Symbol, Lagerstand an Wörtern erkennen) */
export function parseScraperRow(row: Row): Offer {
  const priceText = pick(row, 'price')
  const price = priceText ? parsePrice(priceText) : null
  if (price === null)
    throw new NoPriceFoundError(
      `page-scraper hat keinen lesbaren Preis geliefert (${priceText ?? 'Feld "preis" fehlt'})`,
    )
  const stock = (pick(row, 'stock') ?? '').toLowerCase()
  const available = OUT_WORDS.some((w) => stock.includes(w))
    ? false
    : IN_WORDS.some((w) => stock.includes(w))
      ? true
      : null
  return {
    price,
    currency: pick(row, 'currency')?.trim().toUpperCase() || currencyFromText(priceText ?? ''),
    available,
    comparePrice: null,
    name: pick(row, 'name')?.trim() || null,
    source: 'browser',
  }
}

/** Die Auswahl-Datei für einen Host (shop-configs/<host>.json); Subdomains nutzen die Datei der Hauptdomain. */
export async function shopConfigFor(host: string, config: Config): Promise<string | null> {
  let files: string[]
  try {
    files = await readdir(config.shopConfigDir)
  } catch {
    return null
  }
  const hosts = files.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5).toLowerCase())
  const hit = hosts.find((h) => host === h || host.endsWith(`.${h}`))
  return hit ? path.join(config.shopConfigDir, `${hit}.json`) : null
}

export async function scraperAvailable(config: Config): Promise<boolean> {
  if (!config.pageScraperDir) return false
  try {
    await access(path.join(config.pageScraperDir, 'scraper.js'))
    return true
  } catch {
    return false
  }
}

/** Startet page-scraper als eigenen Prozess (ohne Shell!) und wertet die erste Zeile aus. */
export async function fetchWithBrowser(url: string, shopConfig: string, config: Config): Promise<Offer> {
  if (!config.pageScraperDir) throw new Error('PAGE_SCRAPER_DIR ist nicht gesetzt')
  const dir = await mkdtemp(path.join(tmpdir(), '3dino-scrape-'))
  const out = path.join(dir, 'ergebnis.json')
  try {
    try {
      await run(
        config.nodeBin,
        [
          path.join(config.pageScraperDir, 'scraper.js'),
          url,
          '--config',
          path.resolve(shopConfig),
          '--out',
          out,
          '--profile',
          path.resolve(config.filesDir, '..', 'browser-profile'),
          '--wait',
          '20',
          '--timeout',
          '90',
        ],
        { cwd: config.pageScraperDir, timeout: 120_000 },
      )
    } catch (error) {
      let message = error instanceof Error ? error.message : String(error)
      try {
        const summary = JSON.parse(await readFile(out.replace(/\.json$/, '.summary.json'), 'utf8')) as {
          meldung?: string
        }
        if (summary.meldung) message = summary.meldung
      } catch {
        // keine Zusammenfassung
      }
      throw new Error(`page-scraper: ${message.slice(0, 200)}`)
    }
    const rows = JSON.parse(await readFile(out, 'utf8')) as Row[]
    if (!rows[0]) throw new NoPriceFoundError('page-scraper hat nichts gefunden')
    return parseScraperRow(rows[0])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
