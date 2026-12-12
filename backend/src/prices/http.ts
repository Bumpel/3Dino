import { BlockedError } from './types.ts'

export interface HttpResponse {
  status: number
  contentType: string
  text: string
}

/** HTTP-Zugriff der Preisprüfung. Als Funktion übergeben, damit Tests ohne Internet laufen. */
export type HttpGet = (url: string, accept?: string) => Promise<HttpResponse>

const USER_AGENT = 'Mozilla/5.0 (compatible; 3Dino-Preischeck)'
const MAX_BYTES = 5 * 1024 * 1024

export function nodeHttpGet(timeoutMs: number): HttpGet {
  return async (url, accept = '*/*') => {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.5' },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if ([401, 403, 429, 503].includes(res.status)) {
      await res.body?.cancel()
      throw new BlockedError(`Shop blockiert automatische Abfragen (HTTP ${res.status})`)
    }
    const length = Number(res.headers.get('content-length') ?? 0)
    if (length > MAX_BYTES) {
      await res.body?.cancel()
      throw new Error('Antwort ist zu groß')
    }
    const text = (await res.text()).slice(0, MAX_BYTES)
    return { status: res.status, contentType: res.headers.get('content-type') ?? '', text }
  }
}

export function isJson(res: HttpResponse): boolean {
  return res.contentType.includes('json') || /^\s*[[{]/.test(res.text)
}
