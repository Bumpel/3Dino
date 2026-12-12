import type { FastifyReply } from 'fastify'
import type { FileStorage } from '../storage/types.ts'

/** Schickt eine gespeicherte Datei als Antwort. `download` = als Anhang mit Originalnamen statt im Browser anzeigen. */
export async function sendStoredFile(
  reply: FastifyReply,
  storage: FileStorage,
  file: { storageKey: string; contentType: string; originalName: string; sizeBytes?: number },
  options: { download?: boolean; cacheSeconds?: number } = {},
): Promise<FastifyReply> {
  const stream = await storage.open(file.storageKey)
  const name = file.originalName.split('/').pop() ?? 'datei'
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')
  reply
    .header('Content-Type', file.contentType)
    .header(
      'Content-Disposition',
      `${options.download ? 'attachment' : 'inline'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    )
    .header('Cache-Control', `private, max-age=${options.cacheSeconds ?? 0}`)
  if (file.sizeBytes !== undefined) reply.header('Content-Length', String(file.sizeBytes))
  return reply.send(stream)
}
