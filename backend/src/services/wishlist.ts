import type {
  ImportResult,
  PriceHistoryEntry,
  User,
  WishItem,
  WishItemInput,
  WishItemUpdate,
  Wishlist,
  WishTotals,
} from '@3dino/shared'
import {
  CURRENCIES,
  hostOf,
  legacyWishSchema,
  STOCK_VALUES,
  WISH_CATEGORIES,
  wishItemInputSchema,
  wishItemUpdateSchema,
} from '@3dino/shared'
import { and, asc, desc, eq } from 'drizzle-orm'
import type { Config } from '../config.ts'
import type { Db } from '../db/client.ts'
import { priceHistory, users, wishlistItems } from '../db/schema.ts'
import { ForbiddenError, NotFoundError } from '../errors.ts'
import { pickAdapter } from '../prices/adapters.ts'
import { cachedRates, type Rates, toEur } from '../prices/fx.ts'

export type WishRow = typeof wishlistItems.$inferSelect
type Stock = (typeof STOCK_VALUES)[number]

function toItem(row: WishRow, rates: Rates, autoCheck: boolean): WishItem {
  return {
    id: row.id,
    externalId: row.externalId,
    name: row.name,
    shop: row.shop,
    url: row.url,
    price: row.price,
    currency: row.currency,
    priceEur: toEur(row.price, row.currency, rates),
    comparePrice: row.comparePrice,
    previousPrice: row.previousPrice,
    priceChangedAt: row.priceChangedAt?.toISOString() ?? null,
    category: row.category,
    faction: row.faction,
    description: row.description,
    note: row.note,
    availability: row.availability,
    stock: row.stock,
    bought: row.bought,
    addedAt: row.addedAt,
    checkedAt: row.checkedAt?.toISOString() ?? null,
    checkStatus: row.checkStatus,
    checkMessage: row.checkMessage,
    autoCheck,
  }
}

/** Welche Einträge kann die Preisprüfung abfragen? Je Host nur einmal nachsehen. */
async function autoCheckFlags(rows: WishRow[], config: Config): Promise<boolean[]> {
  const cache = new Map<string, boolean>()
  const flags: boolean[] = []
  for (const row of rows) {
    const host = row.url ? hostOf(row.url) : null
    if (!row.url || !host || row.category === 'links') {
      flags.push(false)
      continue
    }
    if (!cache.has(host)) cache.set(host, (await pickAdapter(row.url, config)) !== 'skip')
    flags.push(cache.get(host) ?? false)
  }
  return flags
}

async function toItems(db: Db, rows: WishRow[], config: Config): Promise<WishItem[]> {
  const rates = await cachedRates(db)
  const flags = await autoCheckFlags(rows, config)
  return rows.map((row, i) => toItem(row, rates, flags[i] ?? false))
}

/** Summen der offenen Wünsche in Euro: ohne Gekauftes und ohne "Shops & Ressourcen" */
export function computeTotals(items: WishItem[]): WishTotals {
  const open = items.filter((i) => !i.bought && i.category !== 'links')
  const shops = new Map<string, { shop: string; count: number; sum: number; withoutPrice: number }>()
  for (const item of open) {
    const key = item.shop || 'Ohne Shop'
    const shop = shops.get(key) ?? { shop: key, count: 0, sum: 0, withoutPrice: 0 }
    shop.count++
    if (item.priceEur === null) shop.withoutPrice++
    else shop.sum = Math.round((shop.sum + item.priceEur) * 100) / 100
    shops.set(key, shop)
  }
  const sum = (list: WishItem[]) => Math.round(list.reduce((s, i) => s + (i.priceEur ?? 0), 0) * 100) / 100
  return {
    open: open.length,
    sum: sum(open),
    sumAvailable: sum(open.filter((i) => i.stock !== 'out')),
    withoutPrice: open.filter((i) => i.priceEur === null).length,
    bought: items.filter((i) => i.bought).length,
    cheaper: open.filter((i) => i.previousPrice !== null && i.price !== null && i.price < i.previousPrice).length,
    shops: [...shops.values()].sort((a, b) => b.sum - a.sum),
  }
}

export async function getWishlist(db: Db, config: Config, ownerId: number, viewer: User): Promise<Wishlist> {
  const [owner] = await db
    .select({ id: users.id, displayName: users.displayName, username: users.username, isActive: users.isActive })
    .from(users)
    .where(eq(users.id, ownerId))
  if (!owner?.isActive) throw new NotFoundError('Diese Wunschliste gibt es nicht.')
  const rows = await db
    .select()
    .from(wishlistItems)
    .where(eq(wishlistItems.userId, ownerId))
    .orderBy(desc(wishlistItems.addedAt), desc(wishlistItems.id))
  const items = await toItems(db, rows, config)
  return {
    owner: { id: owner.id, displayName: owner.displayName, username: owner.username },
    isMine: owner.id === viewer.id,
    items,
    totals: computeTotals(items),
  }
}

export async function getItemRow(db: Db, id: number): Promise<WishRow> {
  const [row] = await db.select().from(wishlistItems).where(eq(wishlistItems.id, id))
  if (!row) throw new NotFoundError('Eintrag nicht gefunden.')
  return row
}

export async function getOwnItemRow(db: Db, id: number, user: User): Promise<WishRow> {
  const row = await getItemRow(db, id)
  if (row.userId !== user.id) throw new ForbiddenError('Das ist nicht deine Wunschliste.')
  return row
}

export async function getItem(db: Db, config: Config, id: number): Promise<WishItem> {
  const [item] = await toItems(db, [await getItemRow(db, id)], config)
  if (!item) throw new NotFoundError('Eintrag nicht gefunden.')
  return item
}

/** Neuer Eintrag im Preisverlauf, wenn sich etwas geändert hat oder der letzte von einem anderen Tag ist. */
export async function addHistory(db: Db, itemId: number, price: number | null, currency: string, stock: Stock) {
  const [last] = await db
    .select()
    .from(priceHistory)
    .where(eq(priceHistory.itemId, itemId))
    .orderBy(desc(priceHistory.id))
    .limit(1)
  const sameDay = last && last.checkedAt.toDateString() === new Date().toDateString()
  if (last && sameDay && last.price === price && last.currency === currency && last.stock === stock) return
  await db.insert(priceHistory).values({ itemId, price, currency, stock })
}

const shopFromUrl = (url: string | null) => (url ? hostOf(url) : null)

export async function createItem(db: Db, userId: number, input: WishItemInput, externalId?: string | null) {
  const data = wishItemInputSchema.parse(input)
  const [row] = await db
    .insert(wishlistItems)
    .values({
      ...data,
      shop: data.shop ?? shopFromUrl(data.url),
      userId,
      externalId: externalId ?? null,
      addedAt: new Date().toISOString().slice(0, 10),
    })
    .returning()
  if (!row) throw new Error('Eintrag wurde nicht angelegt')
  if (row.price !== null) await addHistory(db, row.id, row.price, row.currency, row.stock)
  return row
}

export async function updateItem(db: Db, row: WishRow, input: WishItemUpdate): Promise<void> {
  const raw = wishItemUpdateSchema.parse(input)
  // price ist durch das Schema immer gesetzt (null = leer); nur übernehmen, wenn es mitgeschickt wurde
  const data = { ...raw, ...('price' in input ? {} : { price: undefined }) }
  const changes = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined))
  if (!Object.keys(changes).length) return
  await db.update(wishlistItems).set(changes).where(eq(wishlistItems.id, row.id))
  const price = 'price' in changes ? (changes.price as number | null) : row.price
  const currency = (changes.currency as string | undefined) ?? row.currency
  if (price !== row.price || currency !== row.currency) {
    await addHistory(db, row.id, price, currency, (changes.stock as Stock | undefined) ?? row.stock)
  }
}

export async function deleteItem(db: Db, id: number): Promise<void> {
  await db.delete(wishlistItems).where(eq(wishlistItems.id, id))
}

export async function getHistory(db: Db, itemId: number): Promise<PriceHistoryEntry[]> {
  await getItemRow(db, itemId)
  const rows = await db.select().from(priceHistory).where(eq(priceHistory.itemId, itemId)).orderBy(asc(priceHistory.id))
  return rows.map((r) => ({
    checkedAt: r.checkedAt.toISOString(),
    price: r.price,
    currency: r.currency,
    stock: r.stock,
  }))
}

// ── Import und Export im Format der alten wunschliste.json ─────────────────────────────────────

const pickEnum = <T extends string>(values: readonly T[], value: string | null | undefined, fallback: T): T =>
  values.includes(value as T) ? (value as T) : fallback

/** Ein Eintrag im alten Format -> Eingabe für createItem/updateItem */
export function fromLegacy(raw: unknown): { externalId: string | null; input: WishItemInput } {
  const legacy = legacyWishSchema.parse(raw)
  const input: WishItemInput = {
    name: legacy.name,
    shop: legacy.shop ?? null,
    url: legacy.url ?? null,
    price: legacy.price ?? null,
    currency: pickEnum(CURRENCIES, legacy.cur?.toUpperCase(), 'EUR'),
    category: pickEnum(WISH_CATEGORIES, legacy.cat, 'other'),
    faction: legacy.faction ?? null,
    description: legacy.desc ?? null,
    note: legacy.note ?? null,
    availability: legacy.avail ?? null,
    stock: pickEnum(STOCK_VALUES, legacy.stock, 'unknown'),
    // fehlt "bought" (alte Dateien), bleibt der gekauft-Haken eines schon vorhandenen Eintrags erhalten
    ...(legacy.bought !== undefined && { bought: legacy.bought }),
  }
  return { externalId: legacy.id?.slice(0, 120) ?? null, input }
}

export async function importItems(db: Db, userId: number, items: unknown[], replace: boolean): Promise<ImportResult> {
  const result: ImportResult = { added: 0, updated: 0, errors: [] }
  if (replace) await db.delete(wishlistItems).where(eq(wishlistItems.userId, userId))
  for (const [index, raw] of items.entries()) {
    const name = raw && typeof raw === 'object' && 'name' in raw && typeof raw.name === 'string' ? raw.name : null
    try {
      const { externalId, input } = fromLegacy(raw)
      const parsed = wishItemInputSchema.parse(input) // Fehler hier landen in result.errors
      const existing = externalId
        ? (
            await db
              .select()
              .from(wishlistItems)
              .where(and(eq(wishlistItems.userId, userId), eq(wishlistItems.externalId, externalId)))
          )[0]
        : undefined
      if (existing) {
        await updateItem(db, existing, input)
        result.updated++
      } else {
        await createItem(db, userId, parsed, externalId)
        result.added++
      }
    } catch (error) {
      const message =
        error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues)
          ? error.issues
              .map((i: { path: PropertyKey[]; message: string }) => `${i.path.join('.') || 'Eintrag'}: ${i.message}`)
              .join(', ')
          : error instanceof Error
            ? error.message
            : String(error)
      result.errors.push({ index, name, message })
    }
  }
  return result
}

export async function exportItems(db: Db, userId: number): Promise<Record<string, unknown>[]> {
  const rows = await db
    .select()
    .from(wishlistItems)
    .where(eq(wishlistItems.userId, userId))
    .orderBy(asc(wishlistItems.id))
  return rows.map((r) => ({
    id: r.externalId ?? `w${r.id}`,
    name: r.name,
    shop: r.shop,
    url: r.url,
    price: r.price,
    cur: r.currency,
    note: r.note ?? '',
    cat: r.category,
    faction: r.faction,
    desc: r.description,
    avail: r.availability,
    stock: r.stock,
    added: r.addedAt,
    bought: r.bought,
  }))
}

/** Eine Zeile pro Eintrag wie in der alten Datei: gut lesbar und gut in Git zu vergleichen */
export function formatExport(items: Record<string, unknown>[]): string {
  return `[\n${items.map((i) => JSON.stringify(i)).join(',\n')}\n]\n`
}
