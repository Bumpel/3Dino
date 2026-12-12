import type { Readable } from 'node:stream'

export interface SavedFile {
  size: number
  sha256: string
  sha1: string
  /** Die ersten 16 Bytes, um den Dateityp am Inhalt zu erkennen */
  head: Buffer
}

/**
 * Speicherort für Dateien. Der Rest der App kennt nur diese Schnittstelle, deshalb lässt sich der Speicher
 * (Ordner/Docker-Volume heute, S3/MinIO später) austauschen, ohne Routen oder Services zu ändern.
 *
 * Schlüssel sind Pfade wie "models/12/3f2a….stl": nur a-z, 0-9, "/", ".", "_", "-".
 */
export interface FileStorage {
  /** Speichert einen Stream. Bricht ab (und hinterlässt nichts), wenn er größer als maxBytes ist. */
  save(key: string, data: Readable, maxBytes?: number): Promise<SavedFile>
  open(key: string): Promise<Readable>
  size(key: string): Promise<number>
  exists(key: string): Promise<boolean>
  delete(key: string): Promise<void>
  /** Löscht alle Dateien, deren Schlüssel mit prefix beginnt (z. B. "models/12/") */
  deletePrefix(prefix: string): Promise<void>
}

const KEY_RE = /^[a-z0-9][a-z0-9/._-]*$/

/** Schutz vor Path Traversal: Ein Schlüssel darf nie aus dem Speicher herausführen. */
export function assertValidKey(key: string): void {
  if (!KEY_RE.test(key) || key.includes('..') || key.includes('//') || key.endsWith('/')) {
    throw new Error(`Ungültiger Speicherschlüssel: ${JSON.stringify(key)}`)
  }
}

export function assertValidPrefix(prefix: string): void {
  assertValidKey(`${prefix}x`)
  if (!prefix.endsWith('/')) throw new Error('Ein Präfix muss mit "/" enden')
}

export class FileSizeLimitError extends Error {
  readonly maxBytes: number
  constructor(maxBytes: number) {
    super(`Datei ist größer als ${maxBytes} Bytes`)
    this.maxBytes = maxBytes
  }
}
