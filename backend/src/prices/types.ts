/** Was ein Shop-Adapter über ein Produkt herausfindet */
export interface Offer {
  price: number | null
  currency: string | null
  /** null = unbekannt */
  available: boolean | null
  comparePrice: number | null
  name: string | null
  /** welcher Adapter die Daten geliefert hat */
  source: string
}

/** Der Shop lehnt automatische Abfragen ab (HTTP 401/403/429/503) */
export class BlockedError extends Error {}
/** Die Seite war erreichbar, aber es ließ sich kein Preis darin finden */
export class NoPriceFoundError extends Error {}
/** Dieser Shop wird absichtlich nicht abgefragt */
export class SkippedError extends Error {}
