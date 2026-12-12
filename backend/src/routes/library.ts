/**
 * Verwaltung (nur Admins): bestehende Bibliothek importieren, Desktop-Daten übernehmen, Auswertung anstoßen.
 */
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { BadRequestError } from '../errors.ts'
import { sevenZipAvailable } from '../mesh/archive.ts'
import { importDesktop } from '../services/desktop.ts'
import { LibraryImporter, librarySummary } from '../services/library.ts'

const DESKTOP_MAX = 2 * 1024 * 1024 * 1024

export const libraryRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireAdmin)
  const importer = new LibraryImporter(app.db, app.storage, app.log, {
    maxEntries: app.config.maxZipEntries * 20,
    maxEntryBytes: app.config.maxUploadBytes,
    maxTotalBytes: app.config.maxUploadBytes * 20,
  })

  app.get('/api/admin/library', async () => ({
    configured: Boolean(app.config.libraryDir),
    libraryDir: app.config.libraryDir,
    sevenZip: await sevenZipAvailable(),
    status: importer.status,
    summary: await librarySummary(app.db),
  }))

  app.post('/api/admin/library/scan', async (request) => {
    if (!app.config.libraryDir) throw new BadRequestError('LIBRARY_DIR ist nicht gesetzt (siehe docs/web/betrieb.md).')
    const started = importer.start(app.config.libraryDir, request.user, () => {
      if (app.config.processFiles) app.processor.kick()
    })
    return { started, status: importer.status }
  })

  /** data/catalog.db der Desktop-App (oder ZIP des data-Ordners mit photos/) */
  app.post('/api/admin/desktop-import', async (request) => {
    const file = await request.file({ limits: { fileSize: DESKTOP_MAX } })
    if (!file) throw new BadRequestError('Bitte catalog.db oder eine ZIP des data-Ordners mitschicken.')
    const data = await file.toBuffer()
    return { result: await importDesktop(app.db, app.storage, request.user, data) }
  })

  app.post('/api/admin/process', async () => {
    app.processor.kick()
    return { ok: true }
  })
}
