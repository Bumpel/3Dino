import type { ApiErrorBody } from '@3dino/shared'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import multipart from '@fastify/multipart'
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify'
import {
  hasZodFastifySchemaValidationErrors,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { ZodError } from 'zod'
import { authPlugin } from './auth/plugin.ts'
import { LoginThrottle } from './auth/throttle.ts'
import type { Config } from './config.ts'
import type { Db } from './db/client.ts'
import { AppError } from './errors.ts'
import { type HttpGet, nodeHttpGet } from './prices/http.ts'
import { PriceChecker } from './prices/run.ts'
import { authRoutes } from './routes/auth.ts'
import { builderRoutes } from './routes/builder.ts'
import { catalogRoutes } from './routes/catalog.ts'
import { documentRoutes } from './routes/documents.ts'
import { groupRoutes } from './routes/group.ts'
import { healthRoutes } from './routes/health.ts'
import { hobbyRoutes } from './routes/hobby.ts'
import { libraryRoutes } from './routes/library.ts'
import { modelRoutes } from './routes/models.ts'
import { priceRoutes } from './routes/prices.ts'
import { userRoutes } from './routes/users.ts'
import { wishlistRoutes } from './routes/wishlist.ts'
import { Processor } from './services/processing.ts'
import type { FileStorage } from './storage/types.ts'

declare module 'fastify' {
  interface FastifyInstance {
    config: Config
    db: Db
    storage: FileStorage
    prices: PriceChecker
    processor: Processor
    loginThrottle: LoginThrottle
  }
}

export interface AppDeps {
  config: Config
  db: Db
  storage: FileStorage
  /** HTTP-Zugriff der Preisprüfung; Tests übergeben hier eine Fälschung */
  httpGet?: HttpGet
  logger?: boolean
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' }

/** Kommt die Anfrage von derselben Adresse, unter der der Server erreicht wurde? (Standard-Ports beachten) */
export function isSameHost(origin: string, hostHeader: string | undefined): boolean {
  if (!hostHeader) return false
  try {
    const o = new URL(origin)
    const h = new URL(`${o.protocol}//${hostHeader}`)
    const port = (u: URL) => u.port || DEFAULT_PORTS[u.protocol] || ''
    return o.hostname === h.hostname && port(o) === port(h)
  } catch {
    return false
  }
}

function errorBody(code: string, message: string, details?: { path: string; message: string }[]): ApiErrorBody {
  return { error: { code, message, ...(details && { details }) } }
}

/** Baut die App, ohne einen Port zu öffnen. server.ts startet sie, Tests rufen sie mit app.inject() auf. */
export function buildApp(deps: AppDeps): FastifyInstance {
  const { config } = deps
  const app = Fastify({
    logger: deps.logger === false ? false : { level: config.logLevel },
    trustProxy: config.trustProxy,
    bodyLimit: 10 * 1024 * 1024, // JSON-Anfragen (z. B. Wunschlisten-Import); Uploads laufen über multipart
  }).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  app.decorate('config', config)
  app.decorate('db', deps.db)
  app.decorate('storage', deps.storage)
  app.decorate('loginThrottle', new LoginThrottle())
  app.decorate('processor', new Processor(deps.db, deps.storage, app.log, config.meshWorkers))
  app.decorate(
    'prices',
    new PriceChecker(deps.db, config, deps.httpGet ?? nodeHttpGet(config.priceCheckTimeoutMs), app.log),
  )

  // Die API liefert JSON und Dateien. Die Content-Security-Policy für die Oberfläche setzt nginx bzw. Vite;
  // hier würde sie das Anzeigen von PDFs im Browser verhindern (object-src).
  app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-origin' } })
  app.register(cookie)
  app.register(multipart, {
    limits: { fileSize: config.maxUploadBytes, files: 200, fields: 50, fieldSize: 100_000 },
  })
  app.register(authPlugin)

  // CSRF-Schutz: Ändernde Anfragen aus dem Browser müssen von der eigenen Seite kommen.
  // Browser schicken bei solchen Anfragen immer einen Origin-Header mit; fehlt er (curl, Tests), greift nur SameSite.
  app.addHook('onRequest', async (request) => {
    if (!UNSAFE_METHODS.has(request.method)) return
    const origin = request.headers.origin
    if (!origin) return
    if (config.allowedOrigins.includes(origin) || isSameHost(origin, request.headers.host)) return
    throw new AppError(403, 'FORBIDDEN', 'Anfrage von fremder Seite abgelehnt.')
  })

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((v) => ({
        path: (v.instancePath ?? '').replace(/^\//, '').replaceAll('/', '.'),
        message: v.message ?? 'ungültig',
      }))
      return reply
        .code(400)
        .send(
          errorBody(
            'VALIDATION_FAILED',
            `Ungültige Eingabe: ${details.map((d) => `${d.path} ${d.message}`).join(', ')}`,
            details,
          ),
        )
    }
    if (error instanceof ZodError) {
      const details = error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
      return reply
        .code(400)
        .send(
          errorBody(
            'VALIDATION_FAILED',
            `Ungültige Eingabe: ${details.map((d) => `${d.path} ${d.message}`).join(', ')}`,
            details,
          ),
        )
    }
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message, error.details))
    }
    if (error.code === 'FST_REQ_FILE_TOO_LARGE' || error.code === 'FST_FILES_LIMIT') {
      return reply.code(413).send(errorBody('FILE_TOO_LARGE', 'Die Datei ist zu groß oder es sind zu viele Dateien.'))
    }
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      // Fehler von Fastify selbst, z. B. kaputtes JSON oder falscher Content-Type
      return reply.code(error.statusCode).send(errorBody('BAD_REQUEST', error.message))
    }
    request.log.error(error)
    return reply.code(500).send(errorBody('INTERNAL', 'Interner Fehler. Details stehen im Server-Log.'))
  })

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(errorBody('NOT_FOUND', `${request.method} ${request.url} gibt es nicht.`))
  })

  app.register(healthRoutes)
  app.register(authRoutes)
  app.register(userRoutes)
  app.register(groupRoutes)
  app.register(documentRoutes)
  app.register(modelRoutes)
  app.register(wishlistRoutes)
  app.register(priceRoutes)
  app.register(catalogRoutes)
  app.register(hobbyRoutes)
  app.register(builderRoutes)
  app.register(libraryRoutes)

  app.addHook('onReady', async () => {
    app.prices.startScheduler()
    // Dateien, die beim letzten Beenden noch nicht fertig waren, jetzt auswerten
    if (config.processFiles) app.processor.kick()
  })
  app.addHook('onClose', async () => {
    app.prices.stopScheduler()
    await app.processor.close()
  })
  return app
}
