import { z } from 'zod'
import { httpUrlSchema } from './wishlist.ts'

export const PRICE_TRIGGERS = ['auto', 'manual', 'cli', 'user', 'item'] as const
export type PriceTrigger = (typeof PRICE_TRIGGERS)[number]
export const PRICE_TRIGGER_LABELS: Record<PriceTrigger, string> = {
  auto: 'automatisch',
  manual: 'von Hand (alle)',
  cli: 'Kommandozeile',
  user: 'eigene Liste',
  item: 'einzelner Eintrag',
}

export interface PriceRunSummary {
  id: number
  startedAt: string
  finishedAt: string | null
  trigger: PriceTrigger
  startedBy: string | null
  checked: number
  changed: number
  skipped: number
  errors: number
}
export interface PriceRunDetail extends PriceRunSummary {
  log: string
}

export interface PriceStatus {
  running: boolean
  done: number
  total: number
  trigger: PriceTrigger | null
  intervalHours: number
  nextRunAt: string | null
  lastRun: PriceRunSummary | null
}

export const lookupSchema = z.object({ url: httpUrlSchema })

export interface LookupResult {
  ok: boolean
  adapter: string
  shop: string | null
  name: string | null
  price: number | null
  currency: string | null
  stock: 'in' | 'out' | null
  message: string | null
}

export interface ItemCheckResult {
  log: string[]
}
