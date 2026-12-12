import { eq } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { appInfo } from '../db/schema.ts'
import type { HttpGet } from './http.ts'

export const ECB_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'
const KEY = 'ecb_rates'
const MAX_AGE_MS = 12 * 3600_000

/** 1 EUR = rates[X] Einheiten der Währung X */
export type Rates = Record<string, number>

export function parseEcbXml(xml: string): Rates {
  const rates: Rates = {}
  for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    if (m[1] && m[2]) rates[m[1]] = Number(m[2])
  }
  return rates
}

export function toEur(price: number | null, currency: string | null, rates: Rates): number | null {
  if (price === null) return null
  const cur = (currency ?? 'EUR').toUpperCase()
  if (cur === 'EUR') return Math.round(price * 100) / 100
  const rate = rates[cur]
  return rate ? Math.round((price / rate) * 100) / 100 : null
}

export async function cachedRates(db: Db): Promise<Rates> {
  const [row] = await db.select().from(appInfo).where(eq(appInfo.key, KEY))
  if (!row) return {}
  return (JSON.parse(row.value) as { rates: Rates }).rates
}

/** Holt neue Kurse, wenn die gespeicherten älter als 12 Stunden sind. Fehler sind egal: dann bleiben die alten. */
export async function refreshRates(db: Db, get: HttpGet, log: (msg: string) => void = () => {}): Promise<Rates> {
  const [row] = await db.select().from(appInfo).where(eq(appInfo.key, KEY))
  if (row && Date.now() - row.updatedAt.getTime() < MAX_AGE_MS) return cachedRates(db)
  try {
    const rates = parseEcbXml((await get(ECB_URL, 'application/xml')).text)
    if (Object.keys(rates).length) {
      const value = JSON.stringify({ rates })
      await db
        .insert(appInfo)
        .values({ key: KEY, value })
        .onConflictDoUpdate({ target: appInfo.key, set: { value, updatedAt: new Date() } })
      return rates
    }
  } catch (error) {
    log(`Wechselkurse konnten nicht geladen werden: ${error instanceof Error ? error.message : String(error)}`)
  }
  return cachedRates(db)
}
