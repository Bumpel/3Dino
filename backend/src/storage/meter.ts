import { createHash } from 'node:crypto'
import { Transform, type TransformCallback } from 'node:stream'
import { FileSizeLimitError } from './types.ts'

/**
 * Ein Durchlauf-Stream, der beim Speichern nebenbei Größe, SHA-256, SHA-1 und die ersten Bytes ermittelt
 * und abbricht, sobald die erlaubte Größe überschritten wird.
 */
export class FileMeter extends Transform {
  size = 0
  head = Buffer.alloc(0)
  private readonly hash = createHash('sha256')
  /** SHA-1 wie in der Desktop-App, damit sich deren Markierungen und Listen zuordnen lassen */
  private readonly hash1 = createHash('sha1')
  private readonly maxBytes: number

  constructor(maxBytes = Number.POSITIVE_INFINITY) {
    super()
    this.maxBytes = maxBytes
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.size += chunk.length
    if (this.size > this.maxBytes) {
      callback(new FileSizeLimitError(this.maxBytes))
      return
    }
    if (this.head.length < 16) this.head = Buffer.concat([this.head, chunk.subarray(0, 16 - this.head.length)])
    this.hash.update(chunk)
    this.hash1.update(chunk)
    callback(null, chunk)
  }

  digest(): string {
    return this.hash.digest('hex')
  }

  digestSha1(): string {
    return this.hash1.digest('hex')
  }
}
