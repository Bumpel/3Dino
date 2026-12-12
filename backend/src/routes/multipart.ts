import type { MultipartFile } from '@fastify/multipart'
import type { FastifyRequest } from 'fastify'
import { FileTooLargeError } from '../errors.ts'
import { FileSizeLimitError } from '../storage/types.ts'

/**
 * Geht alle Teile einer multipart-Anfrage durch. Textfelder werden gesammelt und am Ende zurückgegeben,
 * Dateien sofort an `onFile` übergeben (als Stream, nichts landet komplett im Arbeitsspeicher).
 */
export async function readMultipart(
  request: FastifyRequest,
  onFile: (file: MultipartFile) => Promise<void>,
): Promise<Record<string, string>> {
  const fields: Record<string, string> = {}
  for await (const part of request.parts()) {
    if (part.type === 'file') {
      try {
        await onFile(part)
      } catch (error) {
        part.file.resume() // Rest der Datei verwerfen
        throw error
      }
    } else {
      fields[part.fieldname] = String(part.value ?? '')
    }
  }
  return fields
}

/** Übersetzt die beiden Arten von "zu groß" (Fastify-Limit, eigenes Speicherlimit) in einen 413-Fehler. */
export function translateSizeError(error: unknown, maxBytes: number): unknown {
  if (error instanceof FileSizeLimitError) return new FileTooLargeError(maxBytes)
  if (error && typeof error === 'object' && 'code' in error && error.code === 'FST_REQ_FILE_TOO_LARGE') {
    return new FileTooLargeError(maxBytes)
  }
  return error
}
