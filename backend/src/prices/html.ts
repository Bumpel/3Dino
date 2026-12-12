import { parsePrice } from '@3dino/shared'
import * as cheerio from 'cheerio'
import type { HttpGet } from './http.ts'
import { NoPriceFoundError, type Offer } from './types.ts'

const AVAILABILITY: Record<string, boolean | null> = {
  instock: true,
  instoreonly: true,
  limitedavailability: true,
  onlineonly: true,
  outofstock: false,
  soldout: false,
  discontinued: false,
  preorder: null,
  presale: null,
  backorder: null,
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

const isObject = (v: Json | undefined): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Alle Objekte vom Typ Product in einem JSON-LD-Baum (auch in @graph und Listen) */
function* products(node: Json | undefined): Generator<JsonObject> {
  if (Array.isArray(node)) {
    for (const n of node) yield* products(n)
  } else if (isObject(node)) {
    const type = node['@type']
    const types = Array.isArray(type) ? type : [type]
    if (types.includes('Product') || types.includes('ProductGroup')) yield node
    for (const key of ['@graph', 'mainEntity', 'itemListElement']) yield* products(node[key])
  }
}

function offerFrom(product: JsonObject): Offer | null {
  let offers = product.offers
  const variants = product.hasVariant
  if (!offers && Array.isArray(variants) && isObject(variants[0])) offers = variants[0].offers
  if (Array.isArray(offers)) offers = offers[0]
  if (!isObject(offers)) return null
  const raw =
    offers.price ?? offers.lowPrice ?? (isObject(offers.priceSpecification) ? offers.priceSpecification.price : null)
  const price = raw === null || raw === undefined ? null : parsePrice(String(raw))
  if (price === null) return null
  const availability =
    String(offers.availability ?? '')
      .split('/')
      .pop()
      ?.toLowerCase() ?? ''
  return {
    price,
    currency: typeof offers.priceCurrency === 'string' ? offers.priceCurrency : null,
    available: AVAILABILITY[availability] ?? null,
    comparePrice: null,
    name: typeof product.name === 'string' ? product.name : null,
    source: 'json-ld',
  }
}

/** Liest strukturierte Produktdaten (JSON-LD, sonst Meta-Tags), die viele Shops für Suchmaschinen mitliefern. */
export function parseProductHtml(html: string): Offer {
  const $ = cheerio.load(html)
  for (const el of $('script[type="application/ld+json"]').toArray()) {
    let data: Json
    try {
      data = JSON.parse($(el).text()) as Json
    } catch {
      continue
    }
    for (const product of products(data)) {
      const offer = offerFrom(product)
      if (offer) return offer
    }
  }
  const meta = (name: string) =>
    $(`meta[property="${name}"]`).attr('content') ?? $(`meta[name="${name}"]`).attr('content') ?? null
  const amount = meta('product:price:amount') ?? meta('og:price:amount') ?? $('[itemprop="price"]').attr('content')
  const price = amount ? parsePrice(amount) : null
  if (price !== null) {
    const availability = (meta('product:availability') ?? meta('og:availability') ?? '')
      .replace(/\s/g, '')
      .toLowerCase()
    return {
      price,
      currency:
        meta('product:price:currency') ??
        meta('og:price:currency') ??
        $('[itemprop="priceCurrency"]').attr('content') ??
        null,
      available: AVAILABILITY[availability] ?? null,
      comparePrice: null,
      name: meta('og:title'),
      source: 'meta',
    }
  }
  throw new NoPriceFoundError('Kein Preis in der Seite gefunden (keine strukturierten Produktdaten)')
}

export async function fetchHtml(url: string, get: HttpGet): Promise<Offer> {
  const res = await get(url, 'text/html')
  if (res.status === 404) throw new NoPriceFoundError('Seite nicht gefunden (HTTP 404). Ist der Link noch aktuell?')
  if (res.status >= 400) throw new NoPriceFoundError(`Seite antwortet mit HTTP ${res.status}`)
  return parseProductHtml(res.text)
}
