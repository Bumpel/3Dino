/**
 * Kommandozeile für Admin-Aufgaben ohne Oberfläche (z. B. den ersten Admin anlegen).
 *
 *   npm run cli -- user:create <benutzername> --name "Anzeigename" [--admin] [--email a@b.de]
 *   npm run cli -- user:password <benutzername>
 *   npm run cli -- user:list
 *   npm run cli -- user:role <benutzername> admin|user
 *   npm run cli -- user:activate <benutzername> | user:deactivate <benutzername>
 *   npm run cli -- documents:import <ordner> --user <benutzername>
 *   npm run cli -- wishlist:import <benutzername> <datei.json> [--replace]
 *   npm run cli -- wishlist:export <benutzername> [datei.json]
 *   npm run cli -- prices:check [--user <benutzername>]
 *   npm run cli -- library:import --user <admin> [ordner]      (Standard: LIBRARY_DIR)
 *   npm run cli -- files:process                              (offene Vorschaubilder/Maße erzeugen)
 *   npm run cli -- desktop:import <catalog.db|data.zip> --user <benutzername>
 *
 * In Docker:  docker compose exec backend npm run cli -- user:create anna --name Anna --admin
 * Passwörter werden verdeckt abgefragt. Ohne Terminal (z. B. in Skripten) wird eine Zeile von stdin gelesen.
 */
import { createReadStream } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import type { Role, User } from '@3dino/shared'
import { folderFromDirname, ROLES } from '@3dino/shared'
import { loadConfig } from './config.ts'
import { createDb, type Db } from './db/client.ts'
import { nodeHttpGet } from './prices/http.ts'
import { PriceChecker } from './prices/run.ts'
import { importDesktop } from './services/desktop.ts'
import { createDocuments, findBySha, storeDocumentFile } from './services/documents.ts'
import { LibraryImporter } from './services/library.ts'
import { Processor } from './services/processing.ts'
import { createUser, findUserRowByUsername, listUsers, setPassword, toUser, updateUser } from './services/users.ts'
import { exportItems, formatExport, importItems } from './services/wishlist.ts'
import { createStorage } from './storage/index.ts'

class CliError extends Error {}

/** Liest ein Passwort, ohne es anzuzeigen */
async function askPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin })
    for await (const line of rl) {
      rl.close()
      return line
    }
    return ''
  }
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const output = rl as unknown as { _writeToOutput: (s: string) => void }
    rl.question(prompt, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
    output._writeToOutput = (s: string) => {
      if (s.startsWith(prompt)) process.stdout.write(prompt)
    }
  })
}

async function newPassword(): Promise<string> {
  const first = await askPassword('Passwort: ')
  if (!process.stdin.isTTY) return first
  const second = await askPassword('Noch einmal: ')
  if (first !== second) throw new CliError('Die Passwörter stimmen nicht überein.')
  return first
}

async function userByName(db: Db, username: string | undefined): Promise<User> {
  if (!username) throw new CliError('Benutzername fehlt.')
  const row = await findUserRowByUsername(db, username)
  if (!row) throw new CliError(`Benutzer „${username}“ gibt es nicht. Vorhandene: npm run cli -- user:list`)
  return toUser(row)
}

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) files.push(...(await walk(full)))
    else if (e.isFile() && !e.name.startsWith('.')) files.push(full)
  }
  return files
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      email: { type: 'string' },
      admin: { type: 'boolean', default: false },
      user: { type: 'string' },
      replace: { type: 'boolean', default: false },
    },
  })
  const [command, ...args] = positionals
  const config = loadConfig()
  const db = createDb(config.databaseUrl)
  try {
    switch (command) {
      case 'user:create': {
        const username = args[0]
        if (!username) throw new CliError('Aufruf: user:create <benutzername> --name "Anzeigename" [--admin]')
        const user = await createUser(db, {
          username,
          displayName: values.name ?? username,
          email: values.email ?? null,
          role: values.admin ? 'admin' : 'user',
          password: await newPassword(),
        })
        console.log(`Angelegt: ${user.username} (${user.displayName}, ${user.role})`)
        break
      }
      case 'user:password': {
        const user = await userByName(db, args[0])
        await setPassword(db, user.id, await newPassword())
        console.log(`Neues Passwort für ${user.username} gesetzt. Alle Sitzungen wurden beendet.`)
        break
      }
      case 'user:list':
        for (const u of await listUsers(db, { includeInactive: true })) {
          console.log(
            `${String(u.id).padStart(4)}  ${u.username.padEnd(20)} ${u.displayName.padEnd(24)} ${u.role.padEnd(6)} ${u.isActive ? 'aktiv' : 'deaktiviert'}`,
          )
        }
        break
      case 'user:role': {
        const user = await userByName(db, args[0])
        const role = args[1] as Role
        if (!ROLES.includes(role)) throw new CliError(`Rolle muss ${ROLES.join(' oder ')} sein.`)
        console.log(`${(await updateUser(db, user.id, { role })).username} ist jetzt ${role}.`)
        break
      }
      case 'user:activate':
      case 'user:deactivate': {
        const user = await userByName(db, args[0])
        const updated = await updateUser(db, user.id, { isActive: command === 'user:activate' })
        console.log(`${updated.username} ist jetzt ${updated.isActive ? 'aktiv' : 'deaktiviert'}.`)
        break
      }
      case 'documents:import': {
        const root = args[0]
        if (!root) throw new CliError('Aufruf: documents:import <ordner> --user <benutzername>')
        const user = await userByName(db, values.user)
        const storage = createStorage(config)
        const result = { imported: 0, skipped: 0, failed: 0 }
        for (const file of await walk(root)) {
          const relative = path.relative(root, path.dirname(file))
          const folder = relative ? relative.split(path.sep).map(folderFromDirname).join('/') : ''
          try {
            const stored = await storeDocumentFile(
              storage,
              path.basename(file),
              createReadStream(file),
              config.maxUploadBytes,
            )
            if (await findBySha(db, stored.sha256)) {
              await storage.delete(stored.storageKey)
              result.skipped++
              console.log(`  übersprungen (schon vorhanden): ${file}`)
              continue
            }
            await createDocuments(db, [stored], { folder }, user)
            result.imported++
            console.log(`  importiert: ${folder || '(ohne Ordner)'} / ${path.basename(file)}`)
          } catch (error) {
            result.failed++
            console.log(`  FEHLER ${file}: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        console.log(`Importiert: ${result.imported}, übersprungen: ${result.skipped}, fehlerhaft: ${result.failed}`)
        break
      }
      case 'wishlist:import': {
        const user = await userByName(db, args[0])
        if (!args[1]) throw new CliError('Aufruf: wishlist:import <benutzername> <datei.json> [--replace]')
        const data = JSON.parse(await readFile(args[1], 'utf8')) as unknown
        const items = Array.isArray(data) ? data : (data as { items?: unknown[] }).items
        if (!Array.isArray(items)) throw new CliError('Die Datei enthält keine Liste von Einträgen.')
        const result = await importItems(db, user.id, items, values.replace)
        console.log(`Neu: ${result.added}, aktualisiert: ${result.updated}, Fehler: ${result.errors.length}`)
        for (const e of result.errors) console.log(`  Eintrag ${e.index + 1} (${e.name ?? '?'}): ${e.message}`)
        break
      }
      case 'wishlist:export': {
        const user = await userByName(db, args[0])
        const file = args[1] ?? `wunschliste-${user.username}-${new Date().toISOString().slice(0, 10)}.json`
        await writeFile(file, formatExport(await exportItems(db, user.id)), 'utf8')
        console.log(`Gespeichert: ${file}`)
        break
      }
      case 'prices:check': {
        const user = values.user ? await userByName(db, values.user) : null
        const checker = new PriceChecker(db, config, nodeHttpGet(config.priceCheckTimeoutMs), console)
        const run = await checker.run(user ? { trigger: 'user', userId: user.id } : { trigger: 'cli' })
        console.log(run.log.join('\n'))
        console.log(
          `\nGeprüft: ${run.checked}, geändert: ${run.changed}, übersprungen: ${run.skipped}, Fehler: ${run.errors}`,
        )
        break
      }
      case 'library:import': {
        const user = await userByName(db, values.user)
        const dir = args[0] ?? config.libraryDir
        if (!dir) throw new CliError('Ordner angeben oder LIBRARY_DIR setzen.')
        const importer = new LibraryImporter(db, createStorage(config), console as never, {
          maxEntries: config.maxZipEntries * 20,
          maxEntryBytes: config.maxUploadBytes,
          maxTotalBytes: config.maxUploadBytes * 20,
        })
        const timer = setInterval(() => {
          const s = importer.status
          if (s.total) process.stdout.write(`\r${s.done}/${s.total} ${s.current ?? ''}`.slice(0, 120).padEnd(120))
        }, 1000)
        const s = await importer.run(path.resolve(dir), user, () => undefined).finally(() => clearInterval(timer))
        console.log(`\nNeu: ${s.added}, aktualisiert: ${s.updated}, unverändert: ${s.skipped}, Kopien: ${s.copies}`)
        for (const e of s.errors) console.log(`Fehler: ${e}`)
        console.log(
          'Vorschaubilder und Maße erzeugt der Server im Hintergrund (oder jetzt: npm run cli -- files:process).',
        )
        break
      }
      case 'files:process': {
        const processor = new Processor(db, createStorage(config), console as never, config.meshWorkers)
        const timer = setInterval(() => process.stdout.write('.'), 2000)
        const n = await processor.runUntilIdle().finally(() => clearInterval(timer))
        await processor.close()
        console.log(`\n${n} Dateien ausgewertet.`)
        break
      }
      case 'desktop:import': {
        const user = await userByName(db, values.user)
        if (!args[0]) throw new CliError('Datei angeben: data/catalog.db oder eine ZIP des data-Ordners.')
        const result = await importDesktop(db, createStorage(config), user, await readFile(args[0]))
        for (const [k, v] of Object.entries(result)) console.log(`${k}: ${v}`)
        break
      }
      default:
        console.log(
          (await readFile(new URL(import.meta.url), 'utf8'))
            .split('*/')[0]
            ?.replace(/^\/\*\*?/, '')
            .replace(/^ \* ?/gm, ''),
        )
        if (command) throw new CliError(`Unbekannter Befehl: ${command}`)
    }
  } finally {
    await db.$client.end()
  }
}

main().catch((error: unknown) => {
  if (error instanceof CliError || (error instanceof Error && 'statusCode' in error)) {
    console.error(`Fehler: ${error.message}`)
  } else if (error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues)) {
    console.error(
      `Fehler: ${error.issues.map((i: { path: PropertyKey[]; message: string }) => `${i.path.join('.')}: ${i.message}`).join(', ')}`,
    )
  } else {
    console.error(error)
  }
  process.exitCode = 1
})
