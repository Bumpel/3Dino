import { randomUUID } from 'node:crypto'
import type { Readable } from 'node:stream'
import type { DocumentItem, DocumentUpdate, User } from '@3dino/shared'
import { documentUpdateSchema, normalizeFolder, titleFromFilename } from '@3dino/shared'
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm'
import type { Db } from '../db/client.ts'
import { documents, users } from '../db/schema.ts'
import { ForbiddenError, NotFoundError, UnsupportedFileError } from '../errors.ts'
import { cleanFilename, detectImage, extensionOf, looksLikePdf, looksLikeText } from '../storage/filetypes.ts'
import type { FileStorage } from '../storage/types.ts'
import { escapeLike } from './search.ts'

const TYPES: Record<string, { contentType: string; check: (head: Buffer) => boolean }> = {
  pdf: { contentType: 'application/pdf', check: looksLikePdf },
  png: { contentType: 'image/png', check: (h) => detectImage(h)?.format === 'png' },
  jpg: { contentType: 'image/jpeg', check: (h) => detectImage(h)?.format === 'jpg' },
  jpeg: { contentType: 'image/jpeg', check: (h) => detectImage(h)?.format === 'jpg' },
  webp: { contentType: 'image/webp', check: (h) => detectImage(h)?.format === 'webp' },
  txt: { contentType: 'text/plain; charset=utf-8', check: looksLikeText },
  md: { contentType: 'text/markdown; charset=utf-8', check: looksLikeText },
}

export interface StoredDocumentFile {
  originalName: string
  storageKey: string
  contentType: string
  sizeBytes: number
  sha256: string
}

/** Speichert eine hochgeladene Datei und prüft ihren Typ am Inhalt. Wirft bei unerlaubten Dateien (und räumt auf). */
export async function storeDocumentFile(
  storage: FileStorage,
  filename: string,
  stream: Readable,
  maxBytes: number,
): Promise<StoredDocumentFile> {
  const originalName = cleanFilename(filename)
  const ext = extensionOf(originalName)
  const type = TYPES[ext]
  if (!type) {
    stream.resume()
    throw new UnsupportedFileError(
      `${originalName}: Dateityp .${ext || '?'} ist nicht erlaubt (erlaubt: ${Object.keys(TYPES).join(', ')}).`,
    )
  }
  const storageKey = `documents/${randomUUID()}.${ext === 'jpeg' ? 'jpg' : ext}`
  const saved = await storage.save(storageKey, stream, maxBytes)
  if (saved.size === 0 || !type.check(saved.head)) {
    await storage.delete(storageKey)
    throw new UnsupportedFileError(`${originalName}: Der Inhalt passt nicht zur Endung .${ext}.`)
  }
  return { originalName, storageKey, contentType: type.contentType, sizeBytes: saved.size, sha256: saved.sha256 }
}

type DocRow = typeof documents.$inferSelect

function toItem(row: DocRow, uploader: { id: number; displayName: string }, viewer: User): DocumentItem {
  return {
    id: row.id,
    folder: row.folder,
    title: row.title,
    description: row.description,
    originalName: row.originalName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
    uploadedBy: uploader,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    canEdit: viewer.role === 'admin' || viewer.id === row.uploadedBy,
  }
}

const uploaderCols = { id: users.id, displayName: users.displayName }

export async function listDocuments(db: Db, viewer: User, q?: string): Promise<DocumentItem[]> {
  const terms = (q ?? '').trim().split(/\s+/).filter(Boolean)
  const where = terms.length
    ? and(
        ...terms.map((t) =>
          or(
            ilike(documents.title, `%${escapeLike(t)}%`),
            ilike(documents.folder, `%${escapeLike(t)}%`),
            ilike(documents.originalName, `%${escapeLike(t)}%`),
            ilike(documents.description, `%${escapeLike(t)}%`),
          ),
        ),
      )
    : undefined
  const rows = await db
    .select({ doc: documents, uploader: uploaderCols })
    .from(documents)
    .innerJoin(users, eq(users.id, documents.uploadedBy))
    .where(where)
    .orderBy(asc(sql`lower(${documents.folder})`), asc(sql`lower(${documents.title})`))
  return rows.map((r) => toItem(r.doc, r.uploader, viewer))
}

export async function getDocumentRow(db: Db, id: number): Promise<DocRow> {
  const [row] = await db.select().from(documents).where(eq(documents.id, id))
  if (!row) throw new NotFoundError('Dokument nicht gefunden.')
  return row
}

export async function getDocument(db: Db, id: number, viewer: User): Promise<DocumentItem> {
  const [row] = await db
    .select({ doc: documents, uploader: uploaderCols })
    .from(documents)
    .innerJoin(users, eq(users.id, documents.uploadedBy))
    .where(eq(documents.id, id))
  if (!row) throw new NotFoundError('Dokument nicht gefunden.')
  return toItem(row.doc, row.uploader, viewer)
}

export interface NewDocumentMeta {
  folder?: string | undefined
  title?: string | undefined
  description?: string | undefined
}

/** Legt Einträge für bereits gespeicherte Dateien an. Ein Titel gilt nur, wenn es genau eine Datei ist. */
export async function createDocuments(
  db: Db,
  files: StoredDocumentFile[],
  meta: NewDocumentMeta,
  uploader: User,
): Promise<DocumentItem[]> {
  const folder = normalizeFolder(meta.folder ?? '').slice(0, 200)
  const description = meta.description?.trim() || null
  const rows = await db.transaction(async (tx) =>
    tx
      .insert(documents)
      .values(
        files.map((f) => ({
          ...f,
          folder,
          title: (
            (files.length === 1 && meta.title?.trim()) ||
            titleFromFilename(f.originalName) ||
            f.originalName
          ).slice(0, 200),
          description,
          uploadedBy: uploader.id,
        })),
      )
      .returning(),
  )
  return rows.map((r) => toItem(r, { id: uploader.id, displayName: uploader.displayName }, uploader))
}

function assertCanEdit(row: DocRow, user: User): void {
  if (user.role !== 'admin' && row.uploadedBy !== user.id) {
    throw new ForbiddenError('Nur wer das Dokument hochgeladen hat (oder ein Admin) darf es ändern.')
  }
}

export async function updateDocument(db: Db, id: number, input: DocumentUpdate, user: User): Promise<DocumentItem> {
  const data = documentUpdateSchema.parse(input)
  assertCanEdit(await getDocumentRow(db, id), user)
  await db
    .update(documents)
    .set({
      ...(data.title !== undefined && { title: data.title }),
      ...(data.folder !== undefined && { folder: normalizeFolder(data.folder) }),
      ...(data.description !== undefined && { description: data.description || null }),
    })
    .where(eq(documents.id, id))
  return getDocument(db, id, user)
}

export async function deleteDocument(db: Db, storage: FileStorage, id: number, user: User): Promise<void> {
  const row = await getDocumentRow(db, id)
  assertCanEdit(row, user)
  await db.delete(documents).where(eq(documents.id, id))
  await storage.delete(row.storageKey)
}

export async function findBySha(db: Db, sha256: string): Promise<DocRow | undefined> {
  const [row] = await db.select().from(documents).where(eq(documents.sha256, sha256)).limit(1)
  return row
}
