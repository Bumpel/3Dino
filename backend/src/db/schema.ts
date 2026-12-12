import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  unique,
  varchar,
} from 'drizzle-orm/pg-core'

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())
const money = (name: string) => numeric(name, { precision: 10, scale: 2, mode: 'number' })

/** Schlüssel/Wert-Speicher für Kleinigkeiten, z. B. die EZB-Wechselkurse */
export const appInfo = pgTable('app_info', {
  key: varchar('key', { length: 100 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: updatedAt(),
})

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: varchar('username', { length: 32 }).notNull().unique(),
  displayName: varchar('display_name', { length: 60 }).notNull(),
  email: varchar('email', { length: 200 }),
  role: text('role', { enum: ['admin', 'user'] })
    .notNull()
    .default('user'),
  passwordHash: text('password_hash'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
})

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 des Tokens im Cookie. Das Token selbst wird nie gespeichert. */
    id: text('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: varchar('user_agent', { length: 300 }),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
)

export const documents = pgTable(
  'documents',
  {
    id: serial('id').primaryKey(),
    folder: varchar('folder', { length: 200 }).notNull().default(''),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    originalName: varchar('original_name', { length: 255 }).notNull(),
    storageKey: text('storage_key').notNull(),
    contentType: varchar('content_type', { length: 100 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    uploadedBy: integer('uploaded_by')
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('documents_folder_idx').on(t.folder), index('documents_sha_idx').on(t.sha256)],
)

export const models = pgTable(
  'models',
  {
    id: serial('id').primaryKey(),
    ownerId: integer('owner_id')
      .notNull()
      .references(() => users.id),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description'),
    faction: varchar('faction', { length: 100 }),
    category: varchar('category', { length: 100 }),
    scale: varchar('scale', { length: 50 }),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    thumbnailKey: text('thumbnail_key'),
    /** Welche Einheit das Kit darstellt (z. B. "Raptors"), Einheitentyp, Ära, Rüstungsmarke */
    unit: varchar('unit', { length: 120 }),
    utype: varchar('utype', { length: 60 }),
    era: varchar('era', { length: 60 }),
    armour: varchar('armour', { length: 120 }),
    /** Herkunft: "Hochgeladen" oder der oberste Ordner der importierten Bibliothek */
    folder: varchar('folder', { length: 200 }),
    /** Pfad in der Bibliothek, wenn das Kit importiert wurde */
    source: text('source'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('models_owner_idx').on(t.ownerId), index('models_source_idx').on(t.source)],
)

export const modelFiles = pgTable(
  'model_files',
  {
    id: serial('id').primaryKey(),
    modelId: integer('model_id')
      .notNull()
      .references(() => models.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['mesh', 'image', 'slicer', 'other'] }).notNull(),
    originalName: varchar('original_name', { length: 300 }).notNull(),
    storageKey: text('storage_key').notNull(),
    format: varchar('format', { length: 10 }).notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    position: integer('position').notNull().default(0),
    triangles: integer('triangles'),
    sizeX: real('size_x'),
    sizeY: real('size_y'),
    sizeZ: real('size_z'),
    volumeMm3: real('volume_mm3'),
    analysisError: text('analysis_error'),
    /** SHA-1 wie in der Desktop-App: damit lassen sich deren Markierungen und Listen zuordnen */
    sha1: varchar('sha1', { length: 40 }),
    /** Ordner innerhalb des Kits (aus dem ZIP-Pfad), zum Gruppieren */
    dir: varchar('dir', { length: 300 }).notNull().default(''),
    /** bereinigter Anzeigename */
    title: varchar('title', { length: 200 }),
    /** Teiletyp (Head, Arm, Torso …), automatisch aus dem Namen erkannt oder von Hand gesetzt */
    part: varchar('part', { length: 40 }),
    support: text('support', { enum: ['presupported', 'unsupported'] }),
    /** Komma-Liste, z. B. "do not print, check size" */
    tags: text('tags'),
    baseMm: varchar('base_mm', { length: 30 }),
    /** Anzahl getrennter Stücke und offene Kanten (0 = wasserdicht) */
    shells: integer('shells'),
    openEdges: integer('open_edges'),
    /** pending | done | error | skipped: Auswertung und Vorschaubilder im Hintergrund */
    renderState: text('render_state', { enum: ['pending', 'done', 'error', 'skipped'] })
      .notNull()
      .default('pending'),
    /** umgewandelte STL für den Viewer (z. B. aus Slicer-Dateien), sonst null */
    viewKey: text('view_key'),
    /** von Hand geprüft/geändert: die automatische Erkennung überschreibt diese Felder nicht mehr */
    userEdited: boolean('user_edited').notNull().default(false),
    /** mit eigenen Augen geprüft (Teiletyp stimmt) */
    checked: boolean('checked').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('model_files_model_idx').on(t.modelId),
    index('model_files_sha_idx').on(t.sha256),
    index('model_files_render_idx').on(t.renderState),
  ],
)

export const wishlistItems = pgTable(
  'wishlist_items',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** "id" aus einer importierten wunschliste.json, damit ein zweiter Import aktualisiert statt verdoppelt */
    externalId: varchar('external_id', { length: 120 }),
    name: varchar('name', { length: 300 }).notNull(),
    shop: varchar('shop', { length: 120 }),
    url: text('url'),
    price: money('price'),
    currency: varchar('currency', { length: 3 }).notNull().default('EUR'),
    comparePrice: money('compare_price'),
    previousPrice: money('previous_price'),
    priceChangedAt: timestamp('price_changed_at', { withTimezone: true }),
    category: text('category', {
      enum: ['kits', 'heads', 'body', 'weapons', 'basing', 'tools', 'other', 'links'],
    })
      .notNull()
      .default('other'),
    faction: varchar('faction', { length: 120 }),
    description: text('description'),
    note: text('note'),
    availability: varchar('availability', { length: 300 }),
    stock: text('stock', { enum: ['in', 'out', 'late', 'unknown'] })
      .notNull()
      .default('unknown'),
    bought: boolean('bought').notNull().default(false),
    addedAt: date('added_at', { mode: 'string' }),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    checkStatus: text('check_status', { enum: ['ok', 'skipped', 'error'] }),
    checkMessage: text('check_message'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('wishlist_user_idx').on(t.userId), unique('wishlist_user_external_uq').on(t.userId, t.externalId)],
)

export const priceHistory = pgTable(
  'price_history',
  {
    id: serial('id').primaryKey(),
    itemId: integer('item_id')
      .notNull()
      .references(() => wishlistItems.id, { onDelete: 'cascade' }),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
    price: money('price'),
    currency: varchar('currency', { length: 3 }),
    stock: text('stock', { enum: ['in', 'out', 'late', 'unknown'] }),
  },
  (t) => [index('price_history_item_idx').on(t.itemId)],
)

export const priceRuns = pgTable('price_runs', {
  id: serial('id').primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  trigger: text('trigger', { enum: ['auto', 'manual', 'cli', 'user', 'item'] }).notNull(),
  startedBy: integer('started_by').references(() => users.id, { onDelete: 'set null' }),
  checked: integer('checked').notNull().default(0),
  changed: integer('changed').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  errors: integer('errors').notNull().default(0),
  log: text('log').notNull().default(''),
})

// ── Werkstatt und Hobby (pro Benutzer) ───────────────────────────────────────────────────────
// Persönliche Daten hängen am Inhalt einer Datei (SHA-256), nicht an der Zeilen-ID. So bleiben sie erhalten,
// wenn ein Modell neu hochgeladen oder die Bibliothek neu importiert wird (wie in der Desktop-App).

const userRef = () =>
  integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })
const sha = (name = 'file_sha') => varchar(name, { length: 64 }).notNull()

export const marks = pgTable(
  'marks',
  {
    userId: userRef(),
    fileSha: sha(),
    favourite: boolean('favourite').notNull().default(false),
    printed: boolean('printed').notNull().default(false),
    painted: boolean('painted').notNull().default(false),
    qty: integer('qty').notNull().default(0),
    note: varchar('note', { length: 500 }),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.fileSha] })],
)

/** Die aktuelle Druckliste eines Benutzers */
export const printListItems = pgTable(
  'print_list_items',
  {
    userId: userRef(),
    fileId: integer('file_id')
      .notNull()
      .references(() => modelFiles.id, { onDelete: 'cascade' }),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.fileId] })],
)

/** Gespeicherte Listen: Drucklisten, Kitbashes, Squads. Einträge in `data` verweisen per SHA-256 auf Dateien. */
export const lists = pgTable('lists', {
  id: serial('id').primaryKey(),
  userId: userRef(),
  name: varchar('name', { length: 90 }).notNull(),
  kind: text('kind', { enum: ['selection', 'kitbash', 'squad'] }).notNull(),
  data: jsonb('data').notNull(),
  thumbnailKey: text('thumbnail_key'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const printLog = pgTable(
  'print_log',
  {
    id: serial('id').primaryKey(),
    userId: userRef(),
    fileSha: sha(),
    fileName: varchar('file_name', { length: 300 }).notNull(),
    modelTitle: varchar('model_title', { length: 200 }),
    date: date('date', { mode: 'string' }).notNull(),
    result: text('result', { enum: ['ok', 'failed'] }).notNull(),
    resin: varchar('resin', { length: 120 }),
    settings: varchar('settings', { length: 200 }),
    note: varchar('note', { length: 500 }),
    fixed: boolean('fixed').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('print_log_user_idx').on(t.userId)],
)

export const photos = pgTable(
  'photos',
  {
    id: serial('id').primaryKey(),
    userId: userRef(),
    fileSha: sha(),
    storageKey: text('storage_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('photos_sha_idx').on(t.fileSha)],
)

export const recipes = pgTable('recipes', {
  id: serial('id').primaryKey(),
  userId: userRef(),
  name: varchar('name', { length: 90 }).notNull(),
  faction: varchar('faction', { length: 100 }),
  paints: text('paints').notNull().default(''),
  steps: text('steps').notNull().default(''),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const recipeLinks = pgTable(
  'recipe_links',
  {
    userId: userRef(),
    fileSha: sha(),
    recipeId: integer('recipe_id')
      .notNull()
      .references(() => recipes.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.fileSha] })],
)

export const rosters = pgTable('rosters', {
  id: serial('id').primaryKey(),
  userId: userRef(),
  name: varchar('name', { length: 90 }).notNull(),
  faction: varchar('faction', { length: 100 }),
  units: jsonb('units').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** „Gesucht“: Einheiten, die man haben möchte; neue passende Kits in der Sammlung werden angezeigt */
export const wanted = pgTable('wanted', {
  id: serial('id').primaryKey(),
  userId: userRef(),
  name: varchar('name', { length: 90 }).notNull(),
  note: varchar('note', { length: 300 }),
  /** höchste Modell-ID beim Anlegen: Treffer danach gelten als neu */
  sinceModelId: integer('since_model_id').notNull().default(0),
  createdAt: createdAt(),
})

/** „Label falsch?“: Hinweise von Mitgliedern, die ein Admin prüft */
export const flags = pgTable(
  'flags',
  {
    id: serial('id').primaryKey(),
    fileSha: sha(),
    userId: userRef(),
    note: varchar('note', { length: 300 }),
    suggestedPart: varchar('suggested_part', { length: 40 }),
    status: text('status', { enum: ['open', 'applied', 'dismissed'] })
      .notNull()
      .default('open'),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [index('flags_sha_idx').on(t.fileSha)],
)

/** Größenkorrektur für Dateien in falschen Einheiten. source "user" = von Hand gewählt, schlägt jede Schätzung. */
export const scaleFixes = pgTable('scale_fixes', {
  fileSha: varchar('file_sha', { length: 64 }).primaryKey(),
  factor: real('factor').notNull(),
  why: varchar('why', { length: 300 }).notNull(),
  fromMm: real('from_mm'),
  toMm: real('to_mm'),
  source: text('source', { enum: ['auto', 'user'] }).notNull(),
})

/** Formvektor für „Mehr wie dieses“ (aus den gerenderten Ansichten) */
export const similarVectors = pgTable('similar_vectors', {
  fileSha: varchar('file_sha', { length: 64 }).primaryKey(),
  vec: real('vec').array().notNull(),
})

/** Kleine Einstellungen je Benutzer (Plattenplaner, Größenvergleich, Kit-Anordnung …) */
export const userSettings = pgTable(
  'user_settings',
  {
    userId: userRef(),
    key: varchar('key', { length: 100 }).notNull(),
    value: jsonb('value').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
)

/** Importierte Dateien und Archive der Bibliothek: unveränderte Quellen werden beim nächsten Import übersprungen */
export const librarySources = pgTable('library_sources', {
  id: serial('id').primaryKey(),
  path: text('path').notNull().unique(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  mtimeMs: bigint('mtime_ms', { mode: 'number' }).notNull(),
  modelId: integer('model_id').references(() => models.id, { onDelete: 'set null' }),
  state: text('state', { enum: ['done', 'error', 'empty', 'copy'] }).notNull(),
  error: text('error'),
  scannedAt: timestamp('scanned_at', { withTimezone: true }).notNull().defaultNow(),
})
