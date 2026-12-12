const money = new Map<string, Intl.NumberFormat>()

export function formatMoney(value: number | null | undefined, currency = 'EUR'): string {
  if (value === null || value === undefined) return '–'
  let f = money.get(currency)
  if (!f) {
    f = new Intl.NumberFormat('de-DE', { style: 'currency', currency })
    money.set(currency, f)
  }
  return f.format(value)
}

export const formatDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('de-DE') : '–')
export const formatDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '–'

const oneDecimal = (v: number) => v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${oneDecimal(bytes / 1e9)} GB`
  if (bytes >= 1e6) return `${oneDecimal(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}

const mm = (v: number) =>
  v.toLocaleString('de-DE', { minimumFractionDigits: v >= 100 ? 0 : 1, maximumFractionDigits: v >= 100 ? 0 : 1 })
export const formatSize = (s: { x: number; y: number; z: number } | null) =>
  s ? `${mm(s.x)} × ${mm(s.y)} × ${mm(s.z)} mm` : ''

/** "vor 3 Std.", "in 20 Min." */
export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return 'nie'
  const seconds = (Date.now() - new Date(iso).getTime()) / 1000
  const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto', style: 'short' })
  const abs = Math.abs(seconds)
  if (abs < 60) return seconds >= 0 ? 'gerade eben' : 'gleich'
  if (abs < 3600) return rtf.format(-Math.round(seconds / 60), 'minute')
  if (abs < 86400 * 2) return rtf.format(-Math.round(seconds / 3600), 'hour')
  return rtf.format(-Math.round(seconds / 86400), 'day')
}
