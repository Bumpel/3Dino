import type { HttpGet } from './http.ts'
import { isJson } from './http.ts'
import { BlockedError, NoPriceFoundError, type Offer } from './types.ts'

interface ShopifyVariant {
  id: number
  price?: string | number | null
  compare_at_price?: string | number | null
  price_currency?: string
  available?: boolean
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v))

/**
 * Shopify-Shops: Preis und Währung aus /products/<handle>.json (beides steht dort zusammen), Lagerstand aus
 * /products/<handle>.js. Den Preis NICHT aus .js nehmen: Er hängt vom Land/der Sprache des Aufrufers ab und
 * kommt ohne Währungsangabe.
 */
export async function fetchShopify(url: string, get: HttpGet): Promise<Offer> {
  const u = new URL(url)
  const handle = u.pathname.split('/products/')[1]?.split('/')[0]
  if (!handle) throw new NoPriceFoundError('Keine Shopify-Produktadresse (/products/…)')
  const base = `${u.protocol}//${u.host}`
  const wanted = u.searchParams.get('variant')

  const res = await get(`${base}/products/${handle}.json`, 'application/json')
  if (res.status === 404) throw new NoPriceFoundError('Produkt nicht gefunden (HTTP 404). Ist der Link noch aktuell?')
  if (!isJson(res) || res.status >= 400) throw new NoPriceFoundError('Shopify hat keine Produktdaten geliefert')
  const product = (JSON.parse(res.text) as { product?: { title?: string; variants?: ShopifyVariant[] } }).product
  const variants = product?.variants ?? []
  const variant =
    variants.find((v) => String(v.id) === wanted) ??
    [...variants].sort((a, b) => (num(a.price) ?? 0) - (num(b.price) ?? 0))[0]
  if (!variant) throw new NoPriceFoundError('Produkt hat keine Varianten')
  const price = num(variant.price)
  const compare = num(variant.compare_at_price)

  let available: boolean | null = null
  try {
    const js = await get(`${base}/products/${handle}.js`, 'application/json')
    if (isJson(js) && js.status < 400) {
      const data = JSON.parse(js.text) as { available?: boolean; variants?: ShopifyVariant[] }
      const match = data.variants?.find((v) => v.id === variant.id)
      available = Boolean(match?.available ?? data.available)
    }
  } catch (error) {
    if (error instanceof BlockedError) throw error
    // ohne Lagerstand geht es auch
  }
  return {
    price,
    currency: variant.price_currency ?? null,
    available,
    comparePrice: compare !== null && price !== null && compare > price ? compare : null,
    name: product?.title ?? null,
    source: 'shopify',
  }
}
