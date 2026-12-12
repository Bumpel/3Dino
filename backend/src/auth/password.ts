import { PASSWORD_MAX, PASSWORD_MIN } from '@3dino/shared'
import { hash, verify } from '@node-rs/argon2'

// Argon2id mit den Mindestwerten aus dem OWASP Password Storage Cheat Sheet (19 MiB, 2 Durchläufe).
// Salt und Parameter stehen mit im Ergebnis-String ($argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>).
const OPTIONS = { memoryCost: 19456, timeCost: 2, parallelism: 1 }

export function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTIONS)
}

export async function verifyPassword(storedHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(storedHash, plain)
  } catch {
    return false // kaputter Hash in der Datenbank: nie anmelden lassen
  }
}

/** Gibt die Verstöße gegen die Passwortregeln zurück (leer = in Ordnung). */
export function checkPasswordRules(plain: string): string[] {
  const problems: string[] = []
  if (plain.length < PASSWORD_MIN) problems.push(`mindestens ${PASSWORD_MIN} Zeichen`)
  if (plain.length > PASSWORD_MAX) problems.push(`höchstens ${PASSWORD_MAX} Zeichen`)
  if (plain.trim() !== plain) problems.push('keine Leerzeichen am Anfang oder Ende')
  return problems
}

/** Ein gültiger Hash, gegen den geprüft wird, wenn es den Benutzer nicht gibt: gleiche Antwortzeit. */
let dummyHash: Promise<string> | undefined
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword('kein-echtes-passwort-0815')
  return dummyHash
}
