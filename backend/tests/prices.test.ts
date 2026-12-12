import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { priceRuns, wishlistItems } from '../src/db/schema.ts'
import { pickAdapter } from '../src/prices/adapters.ts'
import { parseScraperRow } from '../src/prices/browser.ts'
import { parseEcbXml, toEur } from '../src/prices/fx.ts'
import { parseProductHtml } from '../src/prices/html.ts'
import { fetchShopify } from '../src/prices/shopify.ts'
import { BlockedError, NoPriceFoundError } from '../src/prices/types.ts'
import { fetchWooCommerce } from '../src/prices/woocommerce.ts'
import { FakeHttp, json, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp()

const SHOPIFY_JSON = {
  product: {
    title: 'Helmet Bat Wings',
    variants: [
      { id: 1, price: '12.00', compare_at_price: null, price_currency: 'GBP' },
      { id: 2, price: '10.00', compare_at_price: '14.00', price_currency: 'GBP' },
    ],
  },
}
const SHOPIFY_JS = {
  available: true,
  variants: [
    { id: 1, available: true },
    { id: 2, available: false },
  ],
}
const JSONLD = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},
  {"@type":"Product","name":"Green Stuff 20 cm","offers":{"@type":"Offer","price":"14.25","priceCurrency":"EUR",
  "availability":"https://schema.org/OutOfStock"}}]}</script>`

describe('Shop-Adapter', () => {
  it('wählt den Adapter nach Host', async () => {
    expect(await pickAdapter('https://taschengelddieb.de/products/x', ctx.config)).toBe('shopify')
    expect(await pickAdapter('https://deadlyprintstudio.com/x/', ctx.config)).toBe('woocommerce')
    expect(await pickAdapter('https://de.amazon.de/dp/1', ctx.config)).toBe('skip')
    expect(await pickAdapter('https://neu.example/products/abc', ctx.config)).toBe('shopify-or-html')
    expect(await pickAdapter('https://neu.example/artikel/abc', ctx.config)).toBe('html')
  })

  it('Shopify: Preis und Währung aus .json, Lager aus .js, günstigste oder gewählte Variante', async () => {
    const http = new FakeHttp()
    http.json('https://shop.example/products/bat.json', SHOPIFY_JSON)
    http.json('https://shop.example/products/bat.js', SHOPIFY_JS)
    expect(await fetchShopify('https://shop.example/products/bat', http.get)).toMatchObject({
      price: 10,
      currency: 'GBP',
      comparePrice: 14,
      available: false,
      name: 'Helmet Bat Wings',
    })
    expect(await fetchShopify('https://shop.example/products/bat?variant=1', http.get)).toMatchObject({
      price: 12,
      available: true,
      comparePrice: null,
    })
  })

  it('Shopify: verschwundenes Produkt gibt eine verständliche Meldung', async () => {
    const http = new FakeHttp()
    http.pages.set('https://shop.example/products/weg.json', {
      status: 404,
      contentType: 'application/json',
      text: '{}',
    })
    await expect(fetchShopify('https://shop.example/products/weg', http.get)).rejects.toThrow(
      /nicht gefunden \(HTTP 404\)/,
    )
  })

  it('WooCommerce: Preise in Cent', async () => {
    const http = new FakeHttp()
    http.json('https://deadlyprintstudio.com/wp-json/', [
      {
        name: 'Rubric Marines &#8211; Physical',
        is_in_stock: true,
        prices: { price: '750', regular_price: '900', currency_code: 'EUR', currency_minor_unit: 2 },
      },
    ])
    expect(await fetchWooCommerce('https://deadlyprintstudio.com/rubric/', http.get)).toMatchObject({
      price: 7.5,
      comparePrice: 9,
      currency: 'EUR',
      available: true,
      name: 'Rubric Marines – Physical',
    })
  })

  it('HTML: JSON-LD in @graph, Meta-Tags, sonst Fehler', () => {
    expect(parseProductHtml(JSONLD)).toMatchObject({
      price: 14.25,
      currency: 'EUR',
      available: false,
      name: 'Green Stuff 20 cm',
      source: 'json-ld',
    })
    const meta =
      '<meta property="og:title" content="Pinsel"><meta property="product:price:amount" content="1.234,50"><meta property="product:price:currency" content="EUR">'
    expect(parseProductHtml(meta)).toMatchObject({ price: 1234.5, currency: 'EUR', name: 'Pinsel', source: 'meta' })
    expect(() => parseProductHtml('<p>kein Preis</p>')).toThrow(NoPriceFoundError)
  })

  it('page-scraper-Zeilen werden ausgewertet', () => {
    expect(
      parseScraperRow({ Preis: 'ab 14,25 €', Name: ' Green Stuff ', Lager: 'Nur noch 2 auf Lager' }),
    ).toMatchObject({ price: 14.25, currency: 'EUR', name: 'Green Stuff', available: true })
    expect(parseScraperRow({ preis: '£1,299.00', lager: 'Sold out' })).toMatchObject({
      price: 1299,
      currency: 'GBP',
      available: false,
    })
    expect(() => parseScraperRow({ name: 'x' })).toThrow(NoPriceFoundError)
  })

  it('eine page-scraper-Auswahl geht vor der Skip-Liste', async () => {
    const scraper = path.join(ctx.filesDir, 'page-scraper')
    await mkdir(scraper, { recursive: true })
    await writeFile(path.join(scraper, 'scraper.js'), '')
    await mkdir(ctx.config.shopConfigDir, { recursive: true })
    await writeFile(path.join(ctx.config.shopConfigDir, 'greenstuffworld.com.json'), '{}')
    const url = 'https://www.greenstuffworld.com/de/x.html'
    expect(await pickAdapter(url, ctx.config)).toBe('skip')
    expect(await pickAdapter(url, { ...ctx.config, pageScraperDir: scraper })).toBe('browser')
  })

  it('EZB-Kurse', () => {
    const rates = parseEcbXml("<Cube currency='USD' rate='1.0855'/><Cube currency='GBP' rate='0.83418'/>")
    expect(rates).toEqual({ USD: 1.0855, GBP: 0.83418 })
    expect(toEur(10, 'GBP', rates)).toBe(11.99)
    expect(toEur(10, 'JPY', rates)).toBeNull()
  })
})

describe('Prüflauf', () => {
  async function setup() {
    const anna = await userWithCookie(ctx, 'anna')
    const bert = await userWithCookie(ctx, 'bert')
    const url = 'https://taschengelddieb.de/products/nemesisklaue'
    const add = async (headers: { cookie: string }, payload: Record<string, unknown>) =>
      json<{ item: { id: number } }>(
        await ctx.app.inject({ method: 'POST', url: '/api/wishlist/items', headers, payload }),
      ).item.id
    return {
      anna,
      bert,
      sale: await add(anna.headers, { name: 'Nemesisklaue', url, price: 64, stock: 'in' }),
      same: await add(bert.headers, { name: 'Nemesisklaue (Bert)', url, price: 64 }),
      etsy: await add(anna.headers, { name: 'Etsy', url: 'https://www.etsy.com/listing/1', price: 5 }),
      blocked: await add(anna.headers, { name: 'Blockiert', url: 'https://deadlyprintstudio.com/weg/', price: 5 }),
      bought: await add(anna.headers, { name: 'Gekauft', url, price: 1, bought: true }),
    }
  }

  function fakeShops() {
    ctx.http.pages.set('https://www.ecb.europa.eu', {
      status: 200,
      contentType: 'text/xml',
      text: "<Cube currency='GBP' rate='0.8'/>",
    })
    ctx.http.json('https://taschengelddieb.de/products/nemesisklaue.json', {
      product: { title: 'N', variants: [{ id: 9, price: '54.40', compare_at_price: '64.00', price_currency: 'EUR' }] },
    })
    ctx.http.json('https://taschengelddieb.de/products/nemesisklaue.js', {
      available: false,
      variants: [{ id: 9, available: false }],
    })
    ctx.http.pages.set(
      'https://deadlyprintstudio.com/',
      new BlockedError('Shop blockiert automatische Abfragen (HTTP 403)'),
    )
  }

  const item = async (id: number) => (await ctx.db.select().from(wishlistItems).where(eq(wishlistItems.id, id)))[0]

  it('aktualisiert Preise, merkt Änderungen, überspringt und protokolliert', async () => {
    const ids = await setup()
    fakeShops()
    const run = await ctx.app.prices.run({ trigger: 'manual' })
    expect(run).toMatchObject({ checked: 2, changed: 2, skipped: 1, errors: 1 })
    expect(ctx.http.calls.filter((c) => c.endsWith('nemesisklaue.json'))).toHaveLength(1) // gleiche URL nur einmal
    expect(await item(ids.sale)).toMatchObject({
      price: 54.4,
      previousPrice: 64,
      comparePrice: 64,
      stock: 'out',
      checkStatus: 'ok',
    })
    expect(await item(ids.etsy)).toMatchObject({ checkStatus: 'skipped' })
    expect((await item(ids.blocked))?.checkMessage).toContain('403')
    expect((await item(ids.bought))?.checkedAt).toBeNull()
    const history = json<{ history: { price: number }[] }>(
      await ctx.app.inject({ url: `/api/wishlist/items/${ids.sale}/history`, headers: ids.anna.headers }),
    ).history
    expect(history.map((h) => h.price)).toEqual([64, 54.4])
    const list = json<{ totals: { cheaper: number } }>(
      await ctx.app.inject({ url: '/api/wishlists/me', headers: ids.anna.headers }),
    )
    expect(list.totals.cheaper).toBe(1)
    const [stored] = await ctx.db.select().from(priceRuns)
    expect(stored?.log).toContain('* Nemesisklaue: ausverkauft, Preis 64.00 → 54.40 EUR')
  })

  it('neue Währung zählt nicht als "günstiger"', async () => {
    const { anna } = await setup()
    ctx.http.pages.set('https://www.ecb.europa.eu', { status: 200, contentType: 'text/xml', text: '' })
    ctx.http.json('https://www.archiesforge.co.uk/products/wings.json', {
      product: { title: 'W', variants: [{ id: 1, price: '10.00', price_currency: 'GBP' }] },
    })
    ctx.http.json('https://www.archiesforge.co.uk/products/wings.js', {
      available: true,
      variants: [{ id: 1, available: true }],
    })
    const id = json<{ item: { id: number } }>(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/wishlist/items',
        headers: anna.headers,
        payload: { name: 'Wings', url: 'https://www.archiesforge.co.uk/products/wings', price: 11.63 },
      }),
    ).item.id
    await ctx.app.prices.run({ trigger: 'item', itemIds: [id] })
    expect(await item(id)).toMatchObject({ price: 10, currency: 'GBP', previousPrice: null })
  })

  it('Einzelprüfung über die API, nur für eigene Einträge', async () => {
    const ids = await setup()
    fakeShops()
    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/wishlist/items/${ids.sale}/check`,
      headers: ids.anna.headers,
    })
    expect(res.statusCode).toBe(200)
    expect(json<{ item: { price: number } }>(res).item.price).toBe(54.4)
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: `/api/wishlist/items/${ids.sale}/check`,
          headers: ids.bert.headers,
        })
      ).statusCode,
    ).toBe(403)
    expect((await item(ids.same))?.checkedAt).toBeNull() // nur der eine Eintrag
  })

  it('nur ein Lauf gleichzeitig; Hintergrundlauf und Status', async () => {
    const ids = await setup()
    fakeShops()
    ctx.http.delayMs = 150 // langsames Internet, damit der zweite Start in den laufenden fällt
    const started = await ctx.app.inject({ method: 'POST', url: '/api/wishlist/check', headers: ids.anna.headers })
    expect(started.statusCode).toBe(202)
    const busy = await ctx.app.inject({ method: 'POST', url: '/api/wishlist/check', headers: ids.anna.headers })
    expect(json<{ error: { code: string } }>(busy).error.code).toBe('PRICE_CHECK_RUNNING')
    while (ctx.app.prices.isRunning) await new Promise((r) => setTimeout(r, 20))
    const status = json<{ running: boolean; lastRun: unknown; nextRunAt: string | null }>(
      await ctx.app.inject({ url: '/api/prices/status', headers: ids.anna.headers }),
    )
    expect(status).toMatchObject({ running: false, lastRun: null, nextRunAt: null }) // nur eigene Liste, automatische Prüfung aus
    expect((await item(ids.same))?.checkedAt).toBeNull() // Berts Eintrag wurde nicht geprüft
  })

  it('Admin-Endpunkte: alle prüfen, Läufe mit Protokoll', async () => {
    const ids = await setup()
    fakeShops()
    const admin = await userWithCookie(ctx, 'chef', 'admin')
    expect(
      (await ctx.app.inject({ method: 'POST', url: '/api/admin/price-check', headers: ids.anna.headers })).statusCode,
    ).toBe(403)
    expect(
      (await ctx.app.inject({ method: 'POST', url: '/api/admin/price-check', headers: admin.headers })).statusCode,
    ).toBe(202)
    while (ctx.app.prices.isRunning) await new Promise((r) => setTimeout(r, 20))
    const runs = json<{ runs: { id: number; trigger: string; startedBy: string }[] }>(
      await ctx.app.inject({ url: '/api/admin/price-runs', headers: admin.headers }),
    ).runs
    expect(runs[0]).toMatchObject({ trigger: 'manual', startedBy: 'CHEF' })
    const run = json<{ run: { log: string } }>(
      await ctx.app.inject({ url: `/api/admin/price-runs/${runs[0]?.id}`, headers: admin.headers }),
    ).run
    expect(run.log).toContain('Nemesisklaue')
  })

  it('Lookup für das Formular', async () => {
    const { anna } = await setup()
    fakeShops()
    const res = json<{ ok: boolean; name: string; price: number; stock: string }>(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/wishlist/lookup',
        headers: anna.headers,
        payload: { url: 'https://taschengelddieb.de/products/nemesisklaue' },
      }),
    )
    expect(res).toMatchObject({ ok: true, name: 'N', price: 54.4, stock: 'out' })
    const skip = json<{ ok: boolean; message: string }>(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/wishlist/lookup',
        headers: anna.headers,
        payload: { url: 'https://www.etsy.com/listing/1' },
      }),
    )
    expect(skip.ok).toBe(false)
  })

  it('Zeitplan: erster Lauf 2 Minuten nach Start, danach Abstand zum letzten vollen Lauf', async () => {
    const { PriceChecker } = await import('../src/prices/run.ts')
    const checker = new PriceChecker(ctx.db, { ...ctx.config, priceCheckHours: 6 }, new FakeHttp().get, console)
    const first = await checker.nextRunAt()
    expect((first?.getTime() ?? 0) - Date.now()).toBeGreaterThan(100_000)
    await ctx.db.insert(priceRuns).values([
      { trigger: 'auto', startedAt: new Date('2026-01-01T00:00:00Z') },
      { trigger: 'item', startedAt: new Date('2026-06-01T00:00:00Z') },
    ])
    expect((await checker.nextRunAt())?.toISOString()).toBe('2026-01-01T06:00:00.000Z')
  })
})
