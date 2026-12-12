import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  numeric,
  pgTable,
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
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('models_owner_idx').on(t.ownerId)],
)

export const modelFiles = pgTable(
  'model_files',
  {
    id: serial('id').primaryKey(),
    modelId: integer('model_id')
      .notNull()
      .references(() => models.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['mesh', 'image'] }).notNull(),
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
    createdAt: createdAt(),
  },
  (t) => [index('model_files_model_idx').on(t.modelId)],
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
