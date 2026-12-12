import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalFileStorage } from '../src/storage/local.ts'
import { FileSizeLimitError } from '../src/storage/types.ts'

let dir: string
let storage: LocalFileStorage
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), '3dino-storage-'))
  storage = new LocalFileStorage(dir)
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('LocalFileStorage', () => {
  it('speichert und liest dieselben Bytes, mit Größe und SHA-256', async () => {
    const saved = await storage.save('a/b/datei.txt', Readable.from([Buffer.from('Hallo '), Buffer.from('Dino')]))
    expect(saved.size).toBe(10)
    expect(saved.sha256).toBe(createHash('sha256').update('Hallo Dino').digest('hex'))
    expect(saved.head.toString()).toBe('Hallo Dino')
    expect(await text(await storage.open('a/b/datei.txt'))).toBe('Hallo Dino')
    expect(await storage.size('a/b/datei.txt')).toBe(10)
  })

  it('lehnt Schlüssel ab, die aus dem Speicher herausführen', async () => {
    for (const key of ['../etc/passwd', '/abs', 'a/../../b', 'Groß.txt', 'a//b', 'a/']) {
      await expect(storage.save(key, Readable.from(['x'])), key).rejects.toThrow(/Ungültiger Speicherschlüssel/)
    }
  })

  it('bricht bei zu großen Dateien ab und hinterlässt nichts', async () => {
    await expect(storage.save('gross.bin', Readable.from([Buffer.alloc(600)]), 500)).rejects.toBeInstanceOf(
      FileSizeLimitError,
    )
    expect(await storage.exists('gross.bin')).toBe(false)
    expect(await readdir(path.join(dir, '.tmp'))).toEqual([])
  })

  it('löscht einzeln und nach Präfix', async () => {
    await storage.save('models/1/a.stl', Readable.from(['a']))
    await storage.save('models/1/b.stl', Readable.from(['b']))
    await storage.save('models/2/c.stl', Readable.from(['c']))
    await storage.delete('models/1/a.stl')
    expect(await storage.exists('models/1/a.stl')).toBe(false)
    await storage.deletePrefix('models/1/')
    expect(await storage.exists('models/1/b.stl')).toBe(false)
    expect(await storage.exists('models/2/c.stl')).toBe(true)
    await expect(storage.deletePrefix('models')).rejects.toThrow()
  })
})
