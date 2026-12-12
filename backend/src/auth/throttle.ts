/**
 * Bremse gegen Passwort-Raten: Nach `maxFailures` Fehlversuchen innerhalb von `windowMs` wird ein Schlüssel
 * (IP-Adresse bzw. Benutzername) gesperrt, bis das Zeitfenster abgelaufen ist.
 *
 * Bewusst selbst gebaut statt @fastify/rate-limit: Gezählt werden nur FEHLversuche, und zwar getrennt
 * je IP und je Benutzername. Erfolgreiche Anmeldungen (z. B. mehrere Leute hinter einem Router) zählen nicht.
 * Der Speicher liegt im Prozess; nach einem Neustart sind die Zähler leer (für eine Gruppe ausreichend).
 */
export class LoginThrottle {
  private readonly failures = new Map<string, number[]>()
  private readonly maxFailures: number
  private readonly windowMs: number
  private readonly now: () => number

  constructor(maxFailures = 5, windowMs = 15 * 60_000, now: () => number = Date.now) {
    this.maxFailures = maxFailures
    this.windowMs = windowMs
    this.now = now
  }

  private recent(key: string): number[] {
    const since = this.now() - this.windowMs
    const list = (this.failures.get(key) ?? []).filter((t) => t > since)
    if (list.length) this.failures.set(key, list)
    else this.failures.delete(key)
    return list
  }

  /** Sekunden bis zur nächsten erlaubten Anmeldung, oder 0 wenn erlaubt */
  retryAfter(keys: string[]): number {
    let wait = 0
    for (const key of keys) {
      const list = this.recent(key)
      if (list.length >= this.maxFailures) {
        const oldest = list[list.length - this.maxFailures] ?? this.now()
        wait = Math.max(wait, Math.ceil((oldest + this.windowMs - this.now()) / 1000))
      }
    }
    return wait
  }

  fail(keys: string[]): void {
    for (const key of keys) this.failures.set(key, [...this.recent(key), this.now()])
  }

  succeed(keys: string[]): void {
    for (const key of keys) this.failures.delete(key)
  }

  reset(): void {
    this.failures.clear()
  }
}
