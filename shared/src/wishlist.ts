import { z } from 'zod'

export const WISH_CATEGORIES = ['kits', 'heads', 'body', 'weapons', 'basing', 'tools', 'other', 'links'] as const
export type WishCategory = (typeof WISH_CATEGORIES)[number]
export const WISH_CATEGORY_LABELS: Record<WishCategory, string> = {
  kits: 'Komplettsets & Kits',
  heads: 'Köpfe & Helme',
  body: 'Rücken, Torso & Schulter',
  weapons: 'Waffen & Banner',
  basing: 'Basing & Gelände',
  tools: 'Farben, Werkzeug & Zubehör',
  other: 'Sonstiges',
  links: 'Shops & Ressourcen',
}

export const STOCK_VALUES = ['in', 'out', 'late', 'unknown'] as const
export type Stock = (typeof STOCK_VALUES)[number]
export const STOCK_LABELS: Record<Stock, string> = {
  in: 'Lieferbar',
  late: 'Lieferbar mit Wartezeit',
  out: 'Ausverkauft',
  unknown: 'Unbekannt',
}

export const CURRENCIES = ['EUR', 'GBP', 'USD', 'CHF', 'PLN', 'SEK', 'DKK', 'CZK'] as const
export type Currency = (typeof CURRENCIES)[number]

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

/** Preis als Zahl oder Text ("12,79"). Leer -> null. */
export const priceInputSchema = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === null || v === '') return null
    const n = typeof v === 'number' ? v : Number(v.trim().replace(',', '.'))
    if (!Number.isFinite(n) || n < 0 || n > 1_000_000) {
      ctx.addIssue({ code: 'custom', message: 'kein gültiger Preis' })
      return z.NEVER
    }
    return Math.round(n * 100) / 100
  })

export const httpUrlSchema = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    try {
      const u = new URL(v)
      return u.protocol === 'http:' || u.protocol === 'https:'
    } catch {
      return false
    }
  }, 'muss mit http:// oder https:// beginnen')

export const wishItemInputSchema = z.object({
  name: z.string().trim().min(1, 'Name fehlt').max(300),
  shop: optionalText(120),
  url: z
    .union([httpUrlSchema, z.literal('')])
    .nullish()
    .transform((v) => v || null),
  price: priceInputSchema,
  currency: z.enum(CURRENCIES).default('EUR'),
  category: z.enum(WISH_CATEGORIES).default('other'),
  faction: optionalText(120),
  description: optionalText(2000),
  note: optionalText(1000),
  availability: optionalText(300),
  stock: z.enum(STOCK_VALUES).default('unknown'),
  bought: z.boolean().default(false),
})
export type WishItemInput = z.input<typeof wishItemInputSchema>

export const wishItemUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Name fehlt').max(300).optional(),
  shop: optionalText(120).optional(),
  url: z
    .union([httpUrlSchema, z.literal('')])
    .nullish()
    .transform((v) => v || null)
    .optional(),
  price: priceInputSchema,
  currency: z.enum(CURRENCIES).optional(),
  category: z.enum(WISH_CATEGORIES).optional(),
  faction: optionalText(120).optional(),
  description: optionalText(2000).optional(),
  note: optionalText(1000).optional(),
  availability: optionalText(300).optional(),
  stock: z.enum(STOCK_VALUES).optional(),
  bought: z.boolean().optional(),
})
export type WishItemUpdate = z.input<typeof wishItemUpdateSchema>

export interface WishItem {
  id: number
  externalId: string | null
  name: string
  shop: string | null
  url: string | null
  price: number | null
  currency: string
  /** Preis in Euro (bei Fremdwährung mit EZB-Kurs umgerechnet), null wenn unbekannt */
  priceEur: number | null
  comparePrice: number | null
  previousPrice: number | null
  priceChangedAt: string | null
  category: WishCategory
  faction: string | null
  description: string | null
  note: string | null
  availability: string | null
  stock: Stock
  bought: boolean
  addedAt: string | null
  checkedAt: string | null
  checkStatus: 'ok' | 'skipped' | 'error' | null
  checkMessage: string | null
  /** Kann die automatische Preisprüfung diesen Eintrag abfragen? */
  autoCheck: boolean
}

export interface ShopTotal {
  shop: string
  count: number
  sum: number
  withoutPrice: number
}

export interface WishTotals {
  open: number
  sum: number
  sumAvailable: number
  withoutPrice: number
  bought: number
  cheaper: number
  shops: ShopTotal[]
}

export interface Wishlist {
  owner: { id: number; displayName: string; username: string }
  isMine: boolean
  items: WishItem[]
  totals: WishTotals
}

export interface PriceHistoryEntry {
  checkedAt: string
  price: number | null
  currency: string | null
  stock: Stock | null
}

/** Ein Eintrag der alten wunschliste.json */
export const legacyWishSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String).optional(),
  name: z.string(),
  shop: z.string().nullish(),
  url: z.string().nullish(),
  price: z.union([z.number(), z.string()]).nullish(),
  cur: z.string().nullish(),
  note: z.string().nullish(),
  cat: z.string().nullish(),
  faction: z.string().nullish(),
  desc: z.string().nullish(),
  avail: z.string().nullish(),
  stock: z.string().nullish(),
  added: z.string().nullish(),
  bought: z.boolean().optional(),
})
export type LegacyWish = z.input<typeof legacyWishSchema>

export const wishImportSchema = z.object({
  items: z.array(z.unknown()).max(5000, 'höchstens 5000 Einträge auf einmal'),
  replace: z.boolean().default(false),
})

export interface ImportResult {
  added: number
  updated: number
  errors: { index: number; name: string | null; message: string }[]
}
