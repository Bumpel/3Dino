import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db/client.ts'
import { createStorage } from './storage/index.ts'

const config = loadConfig()
const db = createDb(config.databaseUrl)
const app = buildApp({ config, db, storage: createStorage(config) })
app.addHook('onClose', async () => db.$client.end())

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    app.log.info(`${signal} empfangen, fahre herunter`)
    await app.close()
    process.exit(0)
  })
}

await app.listen({ host: config.host, port: config.port })
