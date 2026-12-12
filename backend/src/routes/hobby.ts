/** Hobby-API: Druckliste, Listen, Druck-Log, Fotos, Farbrezepte, Armeelisten, Gesucht, Armee, Einstellungen */
import {
  listSaveSchema,
  logInputSchema,
  printListChangeSchema,
  recipeLinkSchema,
  recipeSchema,
  rosterSchema,
  settingKeySchema,
  wantedSchema,
} from '@3dino/shared'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { BadRequestError } from '../errors.ts'
import {
  addLog,
  addPhoto,
  addToPrintList,
  addWanted,
  army,
  deleteList,
  deleteLog,
  deletePhoto,
  deleteRecipe,
  deleteRoster,
  deleteWanted,
  gallery,
  getList,
  getLog,
  getPhotoRow,
  getSetting,
  linkRecipe,
  listThumbnailKey,
  markWantedSeen,
  myLists,
  myRecipes,
  myRosters,
  myWanted,
  PHOTO_MAX,
  printList,
  removeFromPrintList,
  renameList,
  saveList,
  saveRecipe,
  saveRoster,
  setLogFixed,
  setSetting,
  wantedBadge,
} from '../services/hobby.ts'
import { sendStoredFile } from './files.ts'

const idParams = z.object({ id: z.coerce.number().int().positive() })

export const hobbyRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook('onRequest', app.requireUser)

  // Fotos kommen als rohes Bild im Body (wie Vorschaubilder bei Modellen)
  app.addContentTypeParser(
    ['image/jpeg', 'image/png', 'image/webp'],
    { parseAs: 'buffer', bodyLimit: PHOTO_MAX },
    (_request, body, done) => done(null, body),
  )

  // ── Druckliste ──
  app.get('/api/printlist', async (request) => ({ items: await printList(app.db, request.user) }))
  app.post('/api/printlist', { schema: { body: printListChangeSchema } }, async (request) => ({
    added: await addToPrintList(app.db, request.user, request.body.fileIds),
  }))
  app.post('/api/printlist/remove', { schema: { body: printListChangeSchema } }, async (request) => {
    await removeFromPrintList(app.db, request.user, request.body.fileIds)
    return { ok: true }
  })
  app.delete('/api/printlist', async (request) => {
    await removeFromPrintList(app.db, request.user, 'all')
    return { ok: true }
  })

  // ── Listen ──
  app.get('/api/lists', async (request) => ({ lists: await myLists(app.db, request.user) }))
  app.get('/api/lists/:id', { schema: { params: idParams } }, async (request) => ({
    list: await getList(app.db, request.user, request.params.id),
  }))
  app.post('/api/lists', { schema: { body: listSaveSchema } }, async (request) => ({
    id: await saveList(app.db, app.storage, request.user, request.body),
  }))
  app.patch(
    '/api/lists/:id',
    { schema: { params: idParams, body: z.object({ name: z.string().max(90) }) } },
    async (request) => {
      await renameList(app.db, request.user, request.params.id, request.body.name)
      return { ok: true }
    },
  )
  app.delete('/api/lists/:id', { schema: { params: idParams } }, async (request) => {
    await deleteList(app.db, app.storage, request.user, request.params.id)
    return { ok: true }
  })
  app.get('/api/lists/:id/thumbnail', { schema: { params: idParams } }, async (request, reply) =>
    sendStoredFile(
      reply,
      app.storage,
      {
        storageKey: await listThumbnailKey(app.db, request.user, request.params.id),
        contentType: 'image/png',
        originalName: 'liste.png',
      },
      { cacheSeconds: 31_536_000 },
    ),
  )

  // ── Druck-Log ──
  app.get(
    '/api/log',
    { schema: { querystring: z.object({ open: z.enum(['0', '1']).optional() }) } },
    async (request) => ({ entries: await getLog(app.db, request.user, { open: request.query.open === '1' }) }),
  )
  app.post('/api/log', { schema: { body: logInputSchema } }, async (request) => ({
    added: await addLog(app.db, request.user, request.body),
  }))
  app.post('/api/log/:id/fixed', { schema: { params: idParams } }, async (request) => {
    await setLogFixed(app.db, request.user, request.params.id)
    return { ok: true }
  })
  app.delete('/api/log/:id', { schema: { params: idParams } }, async (request) => {
    await deleteLog(app.db, request.user, request.params.id)
    return { ok: true }
  })

  // ── Fotos ──
  app.get(
    '/api/photos',
    { schema: { querystring: z.object({ mine: z.enum(['0', '1']).optional() }) } },
    async (request) => ({ photos: await gallery(app.db, request.user, { mine: request.query.mine === '1' }) }),
  )
  app.post('/api/parts/:id/photos', { schema: { params: idParams } }, async (request) => {
    const body = request.body
    if (!Buffer.isBuffer(body)) throw new BadRequestError('Foto als image/jpeg, image/png oder image/webp schicken.')
    return { id: await addPhoto(app.db, app.storage, request.user, request.params.id, body) }
  })
  app.get('/api/photos/:id', { schema: { params: idParams } }, async (request, reply) => {
    const row = await getPhotoRow(app.db, request.params.id)
    const ext = row.storageKey.split('.').pop() ?? 'jpg'
    return sendStoredFile(
      reply,
      app.storage,
      {
        storageKey: row.storageKey,
        contentType: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg',
        originalName: `foto.${ext}`,
      },
      { cacheSeconds: 31_536_000 },
    )
  })
  app.delete('/api/photos/:id', { schema: { params: idParams } }, async (request) => {
    await deletePhoto(app.db, app.storage, request.user, request.params.id)
    return { ok: true }
  })

  // ── Farbrezepte ──
  app.get('/api/recipes', async (request) => ({ recipes: await myRecipes(app.db, request.user) }))
  app.post('/api/recipes', { schema: { body: recipeSchema } }, async (request) => ({
    id: await saveRecipe(app.db, request.user, request.body),
  }))
  app.put('/api/recipes/:id', { schema: { params: idParams, body: recipeSchema } }, async (request) => ({
    id: await saveRecipe(app.db, request.user, request.body, request.params.id),
  }))
  app.delete('/api/recipes/:id', { schema: { params: idParams } }, async (request) => {
    await deleteRecipe(app.db, request.user, request.params.id)
    return { ok: true }
  })
  app.put('/api/recipe-links', { schema: { body: recipeLinkSchema } }, async (request) => {
    await linkRecipe(app.db, request.user, request.body.fileId, request.body.recipeId)
    return { ok: true }
  })

  // ── Armeelisten ──
  app.get('/api/rosters', async (request) => ({ rosters: await myRosters(app.db, request.user) }))
  app.post('/api/rosters', { schema: { body: rosterSchema } }, async (request) => ({
    id: await saveRoster(app.db, request.user, request.body),
  }))
  app.put('/api/rosters/:id', { schema: { params: idParams, body: rosterSchema } }, async (request) => ({
    id: await saveRoster(app.db, request.user, request.body, request.params.id),
  }))
  app.delete('/api/rosters/:id', { schema: { params: idParams } }, async (request) => {
    await deleteRoster(app.db, request.user, request.params.id)
    return { ok: true }
  })

  // ── Gesucht ──
  app.get('/api/wanted', async (request) => ({ wanted: await myWanted(app.db, request.user) }))
  app.get('/api/wanted/badge', async (request) => ({ count: await wantedBadge(app.db, request.user) }))
  app.post('/api/wanted', { schema: { body: wantedSchema } }, async (request) => ({
    id: await addWanted(app.db, request.user, request.body.name, request.body.note),
  }))
  app.post('/api/wanted/seen', async (request) => {
    await markWantedSeen(app.db, request.user)
    return { ok: true }
  })
  app.delete('/api/wanted/:id', { schema: { params: idParams } }, async (request) => {
    await deleteWanted(app.db, request.user, request.params.id)
    return { ok: true }
  })

  // ── Meine Armee ──
  app.get('/api/army', async (request) => ({ rows: await army(app.db, request.user) }))

  // ── Einstellungen (Plattenplaner, Kit-Anordnung, Größenvergleich …) ──
  const keyParams = z.object({ key: settingKeySchema })
  app.get('/api/settings/:key', { schema: { params: keyParams } }, async (request) => ({
    value: await getSetting(app.db, request.user, request.params.key),
  }))
  app.put(
    '/api/settings/:key',
    { schema: { params: keyParams, body: z.object({ value: z.unknown() }) } },
    async (request) => {
      await setSetting(app.db, request.user, request.params.key, request.body.value ?? null)
      return { ok: true }
    },
  )
}
