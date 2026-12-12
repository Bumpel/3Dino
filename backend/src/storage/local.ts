import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { FileMeter } from './meter.ts'
import { assertValidKey, assertValidPrefix, type FileStorage, type SavedFile } from './types.ts'

/** Speichert Dateien in einem Ordner (lokal: backend/data/files, in Docker: das Volume /files). */
export class LocalFileStorage implements FileStorage {
  private readonly root: string

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir)
  }

  private pathFor(key: string): string {
    assertValidKey(key)
    const full = path.join(this.root, key)
    // doppelte Absicherung zusätzlich zur Schlüsselprüfung
    if (!full.startsWith(this.root + path.sep)) throw new Error('Schlüssel führt aus dem Speicher heraus')
    return full
  }

  async save(key: string, data: Readable, maxBytes?: number): Promise<SavedFile> {
    const target = this.pathFor(key)
    const tmpDir = path.join(this.root, '.tmp')
    await mkdir(tmpDir, { recursive: true })
    await mkdir(path.dirname(target), { recursive: true })
    // Erst in eine temporäre Datei schreiben, dann umbenennen: So liegt nie eine halbe Datei unter dem Schlüssel.
    const tmp = path.join(tmpDir, `${randomUUID()}.part`)
    const meter = new FileMeter(maxBytes)
    try {
      await pipeline(data, meter, createWriteStream(tmp))
      await rename(tmp, target)
    } catch (error) {
      await rm(tmp, { force: true })
      throw error
    }
    return { size: meter.size, sha256: meter.digest(), sha1: meter.digestSha1(), head: meter.head }
  }

  async open(key: string): Promise<Readable> {
    const file = this.pathFor(key)
    await stat(file) // wirft ENOENT, bevor ein halber Stream entsteht
    return createReadStream(file)
  }

  async size(key: string): Promise<number> {
    return (await stat(this.pathFor(key))).size
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key))
      return true
    } catch {
      return false
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true })
  }

  async deletePrefix(prefix: string): Promise<void> {
    assertValidPrefix(prefix)
    await rm(path.join(this.root, prefix), { recursive: true, force: true })
  }
}
