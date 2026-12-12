import type { LookupResult, PriceRunDetail, PriceRunSummary, PriceStatus, PriceTrigger } from '@3dino/shared'
import { hostOf } from '@3dino/shared'
import { Cron } from 'croner'
import { and, desc, eq, inArray, isNotNull, ne, type SQL } from 'drizzle-orm'
import type { Config } from '../config.ts'
import type { Db } from '../db/client.ts'
import { priceRuns, users, wishlistItems } from '../db/schema.ts'
import { ConflictError } from '../errors.ts'
import { addHistory, type WishRow } from '../services/wishlist.ts'
import { fetchOffer, pickAdapter } from './adapters.ts'
import { refreshRates } from './fx.ts'
import type { HttpGet } from './http.ts'
import { BlockedError, NoPriceFoundError, type Offer, SkippedError } from './types.ts'

export interface RunOptions {
  trigger: PriceTrigger
  startedBy?: number | null
  userId?: number
  itemIds?: number[]
}

export interface RunResult {
  id: number
  checked: number
  changed: number
  skipped: number
  errors: number
  log: string[]
}

/** Läufe, die den Zeitplan der automatischen Prüfung zurücksetzen (alle Listen geprüft) */
const FULL_RUN_TRIGGERS: PriceTrigger[] = ['auto', 'manual', 'cli']
const FIRST_RUN_DELAY_MS = 2 * 60_000

/** Was die Preisprüfung zum Protokollieren braucht (Fastify-Logger oder console) */
export interface ErrorLogger {
  error(error: unknown, message?: string): void
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)) || 'unbekannter Fehler'

/**
 * Die Preisprüfung: geht offene Wünsche durch, fragt jede URL einmal ab, speichert Preis, Lagerstand,
 * Verlauf und ein Protokoll. Es läuft immer nur eine Prüfung gleichzeitig.
 */
export class PriceChecker {
  private running = false
  private progress = { done: 0, total: 0, trigger: null as PriceTrigger | null }
  private cron: Cron | null = null
  private readonly startedAt = Date.now()
  private readonly db: Db
  private readonly config: Config
  private readonly get: HttpGet
  private readonly log: ErrorLogger
  /** Pause zwischen Anfragen; in Tests 0 */
  delayMs: number

  constructor(db: Db, config: Config, get: HttpGet, log: ErrorLogger) {
    this.db = db
    this.config = config
    this.get = get
    this.log = log
    this.delayMs = config.priceCheckDelayMs
  }

  get isRunning(): boolean {
    return this.running
  }

  async run(options: RunOptions): Promise<RunResult> {
    if (this.running)
      throw new ConflictError('PRICE_CHECK_RUNNING', 'Es läuft schon eine Preisprüfung. Bitte kurz warten.')
    this.running = true
    try {
      return await this.runLocked(options)
    } finally {
      this.running = false
      this.progress = { done: 0, total: 0, trigger: null }
    }
  }

  /** Startet die Prüfung im Hintergrund; die Anfrage kann sofort antworten. */
  start(options: RunOptions): void {
    if (this.running)
      throw new ConflictError('PRICE_CHECK_RUNNING', 'Es läuft schon eine Preisprüfung. Bitte kurz warten.')
    this.run(options).catch((error) => this.log.error(error, 'Preisprüfung fehlgeschlagen'))
  }

  private async runLocked(options: RunOptions): Promise<RunResult> {
    const db = this.db
    const [run] = await db
      .insert(priceRuns)
      .values({ trigger: options.trigger, startedBy: options.startedBy ?? null })
      .returning({ id: priceRuns.id })
    if (!run) throw new Error('Prüflauf konnte nicht angelegt werden')
    const log: string[] = []
    const counts = { checked: 0, changed: 0, skipped: 0, errors: 0 }

    const conditions = [
      eq(wishlistItems.bought, false),
      ne(wishlistItems.category, 'links'),
      isNotNull(wishlistItems.url),
    ]
    if (options.userId !== undefined) conditions.push(eq(wishlistItems.userId, options.userId))
    if (options.itemIds?.length) conditions.push(inArray(wishlistItems.id, options.itemIds))
    const items = await db
      .select()
      .from(wishlistItems)
      .where(and(...conditions))

    // Gleiche URL auf mehreren Listen: nur einmal abfragen
    const byUrl = new Map<string, WishRow[]>()
    for (const item of items) {
      const url = item.url?.trim()
      if (url) byUrl.set(url, [...(byUrl.get(url) ?? []), item])
    }
    this.progress = { done: 0, total: byUrl.size, trigger: options.trigger }
    if (byUrl.size) await refreshRates(db, this.get, (m) => log.push(m))

    let asked = false
    for (const [url, group] of byUrl) {
      const label = `${group[0]?.name ?? url} (${hostOf(url) ?? url})`
      try {
        if ((await pickAdapter(url, this.config)) === 'skip') throw new SkippedError('Bot-Schutz')
        if (asked && this.delayMs) await sleep(this.delayMs)
        asked = true
        const offer = await this.fetchWithRetry(url)
        for (const item of group) {
          const line = await this.apply(item, offer)
          counts.checked++
          if (line.changed) counts.changed++
          log.push(`${line.changed ? '*' : ' '} ${item.name}: ${line.text}`)
        }
      } catch (error) {
        const skipped = error instanceof SkippedError
        const status = skipped ? 'skipped' : 'error'
        const text = skipped ? `übersprungen: ${message(error)}` : message(error)
        await db
          .update(wishlistItems)
          .set({ checkedAt: new Date(), checkStatus: status, checkMessage: text.slice(0, 300) })
          .where(
            inArray(
              wishlistItems.id,
              group.map((i) => i.id),
            ),
          )
        if (skipped) counts.skipped += group.length
        else counts.errors += group.length
        log.push(`${skipped ? ' ' : '!'} ${label}: ${text}`)
      }
      this.progress.done++
    }

    await db
      .update(priceRuns)
      .set({ ...counts, finishedAt: new Date(), log: log.join('\n').slice(-60_000) })
      .where(eq(priceRuns.id, run.id))
    return { id: run.id, ...counts, log }
  }

  private async fetchWithRetry(url: string): Promise<Offer> {
    try {
      return await fetchOffer(url, this.get, this.config)
    } catch (error) {
      if (error instanceof BlockedError || error instanceof NoPriceFoundError || error instanceof SkippedError)
        throw error
      // Netzwerk wackelt oder der Shop liefert kurz etwas Unerwartetes: ein zweiter Versuch
      if (this.delayMs) await sleep(Math.max(3000, this.delayMs * 2))
      return fetchOffer(url, this.get, this.config)
    }
  }

  /** Überträgt ein Angebot auf einen Eintrag. */
  private async apply(item: WishRow, offer: Offer): Promise<{ changed: boolean; text: string }> {
    const changes: string[] = []
    const set: Partial<typeof wishlistItems.$inferInsert> = {
      checkedAt: new Date(),
      checkStatus: 'ok',
      checkMessage: `geprüft (${offer.source})`,
    }
    let stock = item.stock
    if (offer.available !== null) {
      stock = offer.available ? 'in' : 'out'
      if (stock !== item.stock) changes.push(offer.available ? 'wieder lieferbar' : 'ausverkauft')
      set.stock = stock
      set.availability = offer.available ? 'Lieferbar' : 'Ausverkauft'
    }
    let price = item.price
    let currency = item.currency
    if (offer.price !== null) {
      const newCurrency = (offer.currency ?? item.currency ?? 'EUR').toUpperCase().slice(0, 3)
      const newPrice = Math.round(offer.price * 100) / 100
      if (newCurrency === item.currency && item.price !== null && Math.abs(newPrice - item.price) > 0.009) {
        set.previousPrice = item.price
        set.priceChangedAt = new Date()
        changes.push(`Preis ${item.price.toFixed(2)} → ${newPrice.toFixed(2)} ${newCurrency}`)
      } else if (newCurrency !== item.currency || item.price === null) {
        // erste Prüfung oder andere Währung: kein "günstiger geworden"-Hinweis
        set.previousPrice = null
        set.priceChangedAt = null
        changes.push(`Preis jetzt ${newPrice.toFixed(2)} ${newCurrency}`)
      }
      price = newPrice
      currency = newCurrency
      set.price = price
      set.currency = currency
      set.comparePrice = offer.comparePrice !== null && offer.comparePrice > newPrice ? offer.comparePrice : null
    }
    await this.db.update(wishlistItems).set(set).where(eq(wishlistItems.id, item.id))
    if (price !== null) await addHistory(this.db, item.id, price, currency, stock)
    return { changed: changes.length > 0, text: changes.join(', ') || 'unverändert' }
  }

  /** Für das Formular „Wunsch hinzufügen“: Name, Preis und Lagerstand zu einer URL vorschlagen. */
  async lookup(url: string): Promise<LookupResult> {
    const adapter = await pickAdapter(url, this.config)
    const base = { adapter, shop: hostOf(url), name: null, price: null, currency: null, stock: null }
    try {
      const offer = await fetchOffer(url, this.get, this.config)
      return {
        ...base,
        ok: true,
        name: offer.name,
        price: offer.price,
        currency: offer.currency,
        stock: offer.available === null ? null : offer.available ? 'in' : 'out',
        message: null,
      }
    } catch (error) {
      const text =
        error instanceof SkippedError
          ? 'Dieser Shop wird nicht automatisch abgefragt (Bot-Schutz). Bitte selbst ausfüllen.'
          : `Keine Daten gefunden: ${message(error)}`
      return { ...base, ok: false, message: text }
    }
  }

  // ── Zeitplan ─────────────────────────────────────────────────────────────────────────────────

  /** Zeitpunkt der nächsten automatischen Prüfung, berechnet aus dem letzten vollständigen Lauf in der Datenbank. */
  async nextRunAt(): Promise<Date | null> {
    if (this.config.priceCheckHours <= 0) return null
    const [last] = await this.db
      .select({ startedAt: priceRuns.startedAt })
      .from(priceRuns)
      .where(inArray(priceRuns.trigger, FULL_RUN_TRIGGERS))
      .orderBy(desc(priceRuns.startedAt))
      .limit(1)
    if (!last) return new Date(this.startedAt + FIRST_RUN_DELAY_MS)
    return new Date(last.startedAt.getTime() + this.config.priceCheckHours * 3600_000)
  }

  startScheduler(): void {
    if (this.config.priceCheckHours <= 0 || this.cron) return
    // Jede Minute nachsehen, ob eine Prüfung fällig ist. protect: nie zwei Durchläufe gleichzeitig.
    this.cron = new Cron('* * * * *', { protect: true }, async () => {
      try {
        const due = await this.nextRunAt()
        if (due && due.getTime() <= Date.now() && !this.running) await this.run({ trigger: 'auto' })
      } catch (error) {
        this.log.error(error, 'Automatische Preisprüfung fehlgeschlagen')
      }
    })
  }

  stopScheduler(): void {
    this.cron?.stop()
    this.cron = null
  }

  // ── Status und Protokolle ────────────────────────────────────────────────────────────────────

  private async runs(where?: SQL, limit = 50): Promise<PriceRunDetail[]> {
    const rows = await this.db
      .select({ run: priceRuns, startedBy: users.displayName })
      .from(priceRuns)
      .leftJoin(users, eq(users.id, priceRuns.startedBy))
      .where(where)
      .orderBy(desc(priceRuns.id))
      .limit(limit)
    return rows.map(({ run, startedBy }) => ({
      id: run.id,
      startedAt: run.startedAt.toISOString(),
      finishedAt: run.finishedAt?.toISOString() ?? null,
      trigger: run.trigger,
      startedBy,
      checked: run.checked,
      changed: run.changed,
      skipped: run.skipped,
      errors: run.errors,
      log: run.log,
    }))
  }

  async listRuns(): Promise<PriceRunSummary[]> {
    return (await this.runs()).map(({ log: _log, ...summary }) => summary)
  }

  async getRun(id: number): Promise<PriceRunDetail | null> {
    return (await this.runs(eq(priceRuns.id, id), 1))[0] ?? null
  }

  async status(): Promise<PriceStatus> {
    const [last] = await this.runs(
      and(inArray(priceRuns.trigger, FULL_RUN_TRIGGERS), isNotNull(priceRuns.finishedAt)),
      1,
    )
    const next = await this.nextRunAt()
    return {
      running: this.running,
      done: this.progress.done,
      total: this.progress.total,
      trigger: this.progress.trigger,
      intervalHours: this.config.priceCheckHours,
      nextRunAt: next?.toISOString() ?? null,
      lastRun: last ? (({ log: _log, ...s }) => s)(last) : null,
    }
  }
}
