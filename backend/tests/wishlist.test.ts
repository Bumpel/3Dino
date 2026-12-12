import { describe, expect, it } from 'vitest'
import { appInfo } from '../src/db/schema.ts'
import { json, setupTestApp, userWithCookie } from './helpers.ts'

const ctx = setupTestApp()

type Item = {
  id: number
  name: string
  price: number | null
  priceEur: number | null
  bought: boolean
  shop: string | null
  autoCheck: boolean
  category: string
  stock: string
}
type List = {
  isMine: boolean
  items: Item[]
  totals: {
    open: number
    sum: number
    sumAvailable: number
    withoutPrice: number
    bought: number
    shops: { shop: string; sum: number }[]
  }
}

const LEGACY = [
  {
    id: 'nemesisklaue',
    name: 'Kill Team: Nemesisklaue',
    shop: 'Taschengelddieb',
    url: 'https://taschengelddieb.de/products/nemesisklaue',
    price: 54.4,
    cur: 'EUR',
    note: 'statt 64,00 €',
    cat: 'kits',
    faction: 'Night Lords',
    desc: '10 Night Lords',
    avail: 'Ausverkauft',
    stock: 'out',
    added: '2026-11-28',
  },
  {
    id: 'af-banner',
    name: 'Legion Banner',
    shop: "Archie's Forge",
    url: 'https://www.archiesforge.co.uk/products/banner',
    price: 12.79,
    cur: 'EUR',
    cat: 'weapons',
    stock: 'in',
    added: '2026-11-28',
  },
  {
    id: 'gw',
    name: 'Warhammer-Seite',
    shop: 'Shop',
    url: 'https://www.warhammer.com',
    price: null,
    cat: 'links',
    stock: 'unknown',
  },
  {
    id: 'etsy',
    name: 'Etsy-Ding',
    url: 'https://www.etsy.com/listing/1',
    price: '5,50',
    cat: 'quatsch',
    stock: 'egal',
  },
  { id: 'kaputt', name: '', cat: 'kits' },
]

const list = async (headers: { cookie: string }, who = 'me') =>
  json<List>(await ctx.app.inject({ url: `/api/wishlists/${who}`, headers }))

describe('Wunschliste', () => {
  it('anlegen mit Komma-Preis, Shop aus der URL, Rechte', async () => {
    const anna = await userWithCookie(ctx, 'anna')
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/wishlist/items',
      headers: anna.headers,
      payload: { name: 'Pinsel', url: 'https://www.archiesforge.co.uk/products/x', price: '12,50' },
    })
    expect(res.statusCode).toBe(201)
    const item = json<{ item: Item }>(res).item
    expect(item).toMatchObject({ price: 12.5, shop: 'archiesforge.co.uk', category: 'other', autoCheck: true })
    const bert = await userWithCookie(ctx, 'bert')
    const foreign = await list(bert.headers, String(anna.user.id))
    expect(foreign.isMine).toBe(false)
    expect(foreign.items).toHaveLength(1)
    expect(
      (
        await ctx.app.inject({
          method: 'PATCH',
          url: `/api/wishlist/items/${item.id}`,
          headers: bert.headers,
          payload: { name: 'meins' },
        })
      ).statusCode,
    ).toBe(403)
    expect(
      (await ctx.app.inject({ method: 'DELETE', url: `/api/wishlist/items/${item.id}`, headers: bert.headers }))
        .statusCode,
    ).toBe(403)
    expect(
      (
        await ctx.app.inject({
          method: 'POST',
          url: '/api/wishlist/items',
          headers: anna.headers,
          payload: { name: 'x', category: 'quatsch' },
        })
      ).statusCode,
    ).toBe(400)
  })

  it('ändern: gekauft-Haken, Preis bleibt, wenn er nicht mitgeschickt wird; Verlauf', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const item = json<{ item: Item }>(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/wishlist/items',
        headers,
        payload: { name: 'Farbe', price: 4 },
      }),
    ).item
    const bought = json<{ item: Item }>(
      await ctx.app.inject({
        method: 'PATCH',
        url: `/api/wishlist/items/${item.id}`,
        headers,
        payload: { bought: true },
      }),
    ).item
    expect(bought).toMatchObject({ bought: true, price: 4 })
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/wishlist/items/${item.id}`,
      headers,
      payload: { price: '3,50' },
    })
    const history = json<{ history: { price: number }[] }>(
      await ctx.app.inject({ url: `/api/wishlist/items/${item.id}/history`, headers }),
    ).history
    expect(history.map((h) => h.price)).toEqual([4, 3.5])
  })

  it('Import im alten Format, Summen, erneuter Import aktualisiert', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    const res = json<{ added: number; updated: number; errors: { index: number }[] }>(
      await ctx.app.inject({ method: 'POST', url: '/api/wishlist/import', headers, payload: { items: LEGACY } }),
    )
    expect(res).toMatchObject({ added: 4, updated: 0 })
    expect(res.errors.map((e) => e.index)).toEqual([4])
    const data = await list(headers)
    expect(data.totals).toMatchObject({ open: 3, sum: 72.69, sumAvailable: 18.29, withoutPrice: 0 })
    const etsy = data.items.find((i) => i.name === 'Etsy-Ding')
    expect(etsy).toMatchObject({ category: 'other', stock: 'unknown', autoCheck: false, price: 5.5 })
    // gekauft markieren, dann erneut importieren: nichts doppelt, Haken bleibt
    const klaue = data.items.find((i) => i.name.includes('Nemesisklaue'))
    await ctx.app.inject({
      method: 'PATCH',
      url: `/api/wishlist/items/${klaue?.id}`,
      headers,
      payload: { bought: true },
    })
    const again = json<{ added: number; updated: number }>(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/wishlist/import',
        headers,
        payload: { items: [{ ...LEGACY[0], price: 49 }] },
      }),
    )
    expect(again).toMatchObject({ added: 0, updated: 1 })
    const after = await list(headers)
    expect(after.items).toHaveLength(4)
    expect(after.items.find((i) => i.id === klaue?.id)).toMatchObject({ price: 49, bought: true })
    expect(after.totals.bought).toBe(1)
  })

  it('Export im alten Format, Import bei jemand anderem ergibt dieselbe Liste', async () => {
    const anna = await userWithCookie(ctx, 'anna')
    await ctx.app.inject({
      method: 'POST',
      url: '/api/wishlist/import',
      headers: anna.headers,
      payload: { items: LEGACY.slice(0, 3) },
    })
    const res = await ctx.app.inject({ url: '/api/wishlist/export', headers: anna.headers })
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="wunschliste-anna-/)
    const exported = JSON.parse(res.body) as { id: string; cat: string; cur: string }[]
    expect(exported.map((e) => e.id)).toEqual(['nemesisklaue', 'af-banner', 'gw'])
    expect(res.body.split('\n')).toHaveLength(6) // [ + 3 Zeilen + ] + leere Zeile
    const bert = await userWithCookie(ctx, 'bert')
    await ctx.app.inject({
      method: 'POST',
      url: '/api/wishlist/import',
      headers: bert.headers,
      payload: { items: exported },
    })
    const strip = (l: List) => l.items.map(({ id: _id, ...rest }) => rest).sort((a, b) => a.name.localeCompare(b.name))
    expect(strip(await list(bert.headers))).toEqual(strip(await list(anna.headers)))
  })

  it('replace leert die Liste vorher', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    await ctx.app.inject({ method: 'POST', url: '/api/wishlist/items', headers, payload: { name: 'alt' } })
    await ctx.app.inject({
      method: 'POST',
      url: '/api/wishlist/import',
      headers,
      payload: { items: LEGACY.slice(1, 2), replace: true },
    })
    expect((await list(headers)).items.map((i) => i.name)).toEqual(['Legion Banner'])
  })

  it('Fremdwährung wird mit gespeichertem EZB-Kurs umgerechnet', async () => {
    const { headers } = await userWithCookie(ctx, 'anna')
    await ctx.db.insert(appInfo).values({ key: 'ecb_rates', value: JSON.stringify({ rates: { GBP: 0.8 } }) })
    const item = json<{ item: Item }>(
      await ctx.app.inject({
        method: 'POST',
        url: '/api/wishlist/items',
        headers,
        payload: { name: 'Bits', price: 10, currency: 'GBP' },
      }),
    ).item
    expect(item.priceEur).toBe(12.5)
    expect((await list(headers)).totals.sum).toBe(12.5)
  })
})
