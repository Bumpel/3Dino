/** Baukasten-API: ähnliche Teile, Vorschläge, Zufall, Squad-Pool und die Exporte als ZIP */
import { exportSchema, kitbashExportSchema, squadExportSchema } from '@3dino/shared'
import type { FastifyReply } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { randomPart, similar, squadPool, suggest } from '../services/builder.ts'
import { exportKitbash, exportPrintJob, exportSquad, safeName, type ZipJob } from '../services/exporter.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })

function sendZip(reply: FastifyReply, job: ZipJob, name: string) {
  const file = `${safeName(name, 'export')}.zip`
  const ascii = file.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')
  job.done.catch(() => undefined)
  return reply
    .header('Content-Type', 'application/zip')
    .header('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file)}`)
    .header('Cache-Control', 'no-store')
    .send(job.zip.outputStream)
}

export const builderRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireUser)

  app.get(
    '/api/parts/:id/similar',
    {
      schema: {
        params: idParams,
        querystring: z.object({ limit: z.coerce.number().int().min(1).max(60).default(24) }),
      },
    },
    async (request) => ({ items: await similar(app.db, request.user, request.params.id, request.query.limit) }),
  )

  app.get(
    '/api/builder/random',
    {
      schema: {
        querystring: z.object({ part: z.string().max(40).optional(), faction: z.string().max(100).optional() }),
      },
    },
    async (request) => ({ part: await randomPart(app.db, request.user, request.query) }),
  )

  app.get(
    '/api/builder/suggest',
    {
      schema: {
        querystring: z.object({
          part: z.string().max(40),
          other: z.coerce.number().int().positive().optional(),
          body: z.coerce.number().int().positive().optional(),
          legs: z.coerce.number().int().positive().optional(),
        }),
      },
    },
    async (request) => ({ items: await suggest(app.db, request.user, request.query) }),
  )

  app.get(
    '/api/builder/squad-pool',
    {
      schema: {
        querystring: z.object({
          models: z
            .string()
            .max(2000)
            .transform((s) =>
              s
                .split(',')
                .map(Number)
                .filter((n) => Number.isInteger(n) && n > 0)
                .slice(0, 50),
            ),
        }),
      },
    },
    async (request) => ({ items: await squadPool(app.db, request.user, request.query.models) }),
  )

  // ── Exporte (ZIP-Download) ──
  // Ein Formular-POST aus dem Browser lädt die Datei direkt herunter; JSON geht für Skripte genauso.
  app.post('/api/export/print', { schema: { body: exportSchema } }, async (request, reply) =>
    sendZip(
      reply,
      exportPrintJob(app.db, app.storage, app.processor.meshPool, request.body.fileIds, request.body.fixScale),
      request.body.name,
    ),
  )
  app.post('/api/export/kitbash', { schema: { body: kitbashExportSchema } }, async (request, reply) =>
    sendZip(reply, exportKitbash(app.db, app.storage, app.processor.meshPool, request.body), request.body.name),
  )
  app.post('/api/export/squad', { schema: { body: squadExportSchema } }, async (request, reply) =>
    sendZip(reply, exportSquad(app.db, app.storage, app.processor.meshPool, request.body), request.body.name),
  )
}
