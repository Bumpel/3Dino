import * as cheerio from 'cheerio'
import type { HttpGet } from './http.ts'
import { isJson } from './http.ts'
import { NoPriceFoundError, type Offer } from './types.ts'

interface WooProduct {
  name?: string
  is_in_stock?: boolean
  prices?: { price?: string; regular_price?: string; currency_code?: string; currency_minor_unit?: number }
}

/** WooCommerce-Shops über die öffentliche Store-API. Preise kommen in der kleinsten Einheit (Cent). */
export async function fetchWooCommerce(url: string, get: HttpGet): Promise<Offer> {
  const u = new URL(url)
  const slug = u.pathname.split('/').filter(Boolean).pop()
  if (!slug) throw new NoPriceFoundError('Keine Produktadresse')
  const res = await get(
    `${u.protocol}//${u.host}/wp-json/wc/store/v1/products?slug=${encodeURIComponent(slug)}`,
    'application/json',
  )
  const list = isJson(res) ? (JSON.parse(res.text) as WooProduct[]) : []
  const product = Array.isArray(list) ? list[0] : undefined
  const prices = product?.prices
  if (!product || !prices?.price) throw new NoPriceFoundError('WooCommerce kennt dieses Produkt nicht')
  const factor = 10 ** (prices.currency_minor_unit ?? 2)
  const price = Number(prices.price) / factor
  const regular = Number(prices.regular_price ?? 0) / factor
  return {
    price,
    currency: prices.currency_code ?? null,
    available: product.is_in_stock ?? null,
    comparePrice: regular > price ? regular : null,
    name: product.name ? cheerio.load(product.name).text() : null,
    source: 'woocommerce',
  }
}
