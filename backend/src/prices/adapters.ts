import { hostOf } from '@3dino/shared'
import type { Config } from '../config.ts'
import { fetchWithBrowser, scraperAvailable, shopConfigFor } from './browser.ts'
import { fetchHtml } from './html.ts'
import type { HttpGet } from './http.ts'
import { fetchShopify } from './shopify.ts'
import { BlockedError, type Offer, SkippedError } from './types.ts'
import { fetchWooCommerce } from './woocommerce.ts'

/** Eingebaute Shop-Listen (aus dem ursprünglichen check_prices.py) */
export const SHOPIFY_HOSTS = ['archiesforge.co.uk', 'dragoongaming.co.uk', 'taschengelddieb.de']
export const WOOCOMMERCE_HOSTS = ['deadlyprintstudio.com']
/** Shops mit Bot-Schutz: werden gar nicht erst angefragt (außer es gibt eine page-scraper-Auswahl) */
export const SKIP_HOSTS = [
  'warhammer.com',
  'amazon.de',
  'amazon.com',
  'amazon.co.uk',
  'etsy.com',
  'greenstuffworld.com',
  'myminifactory.com',
]

export type AdapterName = 'browser' | 'skip' | 'shopify' | 'woocommerce' | 'shopify-or-html' | 'html'

const matches = (host: string, list: string[]) => list.some((h) => host === h || host.endsWith(`.${h}`))

/** Welcher Adapter ist für diese URL zuständig? (Reihenfolge: browser, skip, shopify, woocommerce, html) */
export async function pickAdapter(url: string, config: Config): Promise<AdapterName> {
  const host = hostOf(url)
  if (!host) return 'skip'
  if ((await shopConfigFor(host, config)) && (await scraperAvailable(config))) return 'browser'
  if (matches(host, SKIP_HOSTS)) return 'skip'
  if (matches(host, SHOPIFY_HOSTS)) return 'shopify'
  if (matches(host, WOOCOMMERCE_HOSTS)) return 'woocommerce'
  if (new URL(url).pathname.includes('/products/')) return 'shopify-or-html'
  return 'html'
}

/** Synchrone Kurzform für Listen (ohne page-scraper-Prüfung): Wird diese URL übersprungen? */
export function isSkippedHost(url: string): boolean {
  const host = hostOf(url)
  return !host || matches(host, SKIP_HOSTS)
}

export async function fetchOffer(url: string, get: HttpGet, config: Config): Promise<Offer> {
  const adapter = await pickAdapter(url, config)
  switch (adapter) {
    case 'skip':
      throw new SkippedError('Bot-Schutz, wird nicht automatisch abgefragt')
    case 'browser': {
      const host = hostOf(url) ?? ''
      const shopConfig = await shopConfigFor(host, config)
      if (!shopConfig) throw new SkippedError('keine Auswahl-Datei')
      return fetchWithBrowser(url, shopConfig, config)
    }
    case 'shopify':
      return fetchShopify(url, get)
    case 'woocommerce':
      return fetchWooCommerce(url, get)
    case 'shopify-or-html':
      try {
        return await fetchShopify(url, get)
      } catch (error) {
        if (error instanceof BlockedError) throw error
        return fetchHtml(url, get)
      }
    case 'html':
      return fetchHtml(url, get)
  }
}
