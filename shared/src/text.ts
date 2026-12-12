/** Kleine Hilfsfunktionen für Texte, die Backend und Frontend brauchen. Keine Abhängigkeiten zu Node oder Browser. */

/** "Night_Lords-Raptor_v2.stl" -> "Night Lords Raptor v2" */
export function titleFromFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name
  return base
    .replace(/\.[^.]+$/, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** "1_Regeln" -> "Regeln", "03 Night Lords" -> "Night Lords" (führende Nummer eines Ordners entfernen) */
export function folderFromDirname(name: string): string {
  return name
    .replace(/^\d+[_\s.-]+/, '')
    .replace(/_/g, ' ')
    .trim()
}

/** Ordnerpfade vereinheitlichen: "  Regeln // Kern " -> "Regeln/Kern" */
export function normalizeFolder(folder: string): string {
  return folder
    .split('/')
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('/')
}

/**
 * Liest einen Preis aus einem Text: "12,79 €", "£10.00", "1.234,50", "1,234.50", "ab 9,99 EUR".
 * Gibt null zurück, wenn keine Zahl darin steht.
 */
export function parsePrice(text: string): number | null {
  const match = text.replace(/ /g, ' ').match(/\d[\d.,\s]*/)
  if (!match) return null
  let s = match[0].replace(/\s/g, '')
  s = s.replace(/[.,]$/, '')
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma >= 0 && lastDot >= 0) {
    // Das spätere Zeichen ist das Dezimaltrennzeichen
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma >= 0) {
    // "12,79" -> Dezimal; "1,234" (genau drei Ziffern danach, mehrere Gruppen) -> Tausender
    const parts = s.split(',')
    s = parts.length > 2 || parts[1]?.length === 3 ? parts.join('') : s.replace(',', '.')
  } else if (lastDot >= 0) {
    const parts = s.split('.')
    if (parts.length > 2 || (parts[1]?.length === 3 && parts[0] !== '0')) s = parts.join('')
  }
  const value = Number(s)
  return Number.isFinite(value) ? value : null
}

/** Erkennt die Währung aus einem Preistext ("£10.00" -> GBP). */
export function currencyFromText(text: string): string | null {
  const t = text.toUpperCase()
  if (t.includes('€') || /\bEUR\b/.test(t)) return 'EUR'
  if (t.includes('£') || /\bGBP\b/.test(t)) return 'GBP'
  if (/\bCHF\b/.test(t)) return 'CHF'
  if (/\bUSD\b/.test(t) || t.includes('US$')) return 'USD'
  if (t.includes('ZŁ') || /\bPLN\b/.test(t)) return 'PLN'
  if (t.includes('$')) return 'USD'
  return null
}

/** Host einer URL ohne "www." ("https://www.archiesforge.co.uk/x" -> "archiesforge.co.uk"). */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}
