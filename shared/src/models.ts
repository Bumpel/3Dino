import { z } from 'zod'
import { catalogFilterSchema, type PartSummary } from './catalog.ts'

/** Formate, die der Browser direkt als 3D-Modell anzeigt */
export const MESH_FORMATS = ['stl', 'obj', '3mf'] as const
/** Druckdateien aus Slicern (Lychee, Chitubox): Vorschau und 3D-Ansicht werden auf dem Server erzeugt */
export const SLICER_FORMATS = ['lys', 'chitubox', 'ctb'] as const
/** werden gespeichert und zum Download angeboten, aber nicht angezeigt */
export const OTHER_FORMATS = ['blend'] as const
export const IMAGE_FORMATS = ['png', 'jpg', 'jpeg', 'webp'] as const
export type MeshFormat = (typeof MESH_FORMATS)[number]
export const ARCHIVE_FORMATS = ['zip', 'rar', '7z'] as const
export const MODEL_UPLOAD_EXTENSIONS = [
  ...MESH_FORMATS,
  ...SLICER_FORMATS,
  ...OTHER_FORMATS,
  ...IMAGE_FORMATS,
  ...ARCHIVE_FORMATS,
] as const
export const FILE_KINDS = ['mesh', 'image', 'slicer', 'other'] as const
export type FileKind = (typeof FILE_KINDS)[number]

export const MODEL_SORTS = ['new', 'old', 'name', 'updated', 'parts', 'size'] as const

const tagsSchema = z
  .union([z.array(z.string()), z.string()])
  .transform((v) => (Array.isArray(v) ? v : v.split(',')))
  .transform((tags) => [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, 30))
  .pipe(z.array(z.string().max(40)))

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

export const modelMetaSchema = z.object({
  title: z.string().trim().min(1, 'Titel fehlt').max(200),
  description: optionalText(4000),
  faction: optionalText(100),
  category: optionalText(100),
  scale: optionalText(50),
  tags: tagsSchema.default([]),
  unit: optionalText(120),
  utype: optionalText(60),
  era: optionalText(60),
  armour: optionalText(120),
})
export type ModelMeta = z.input<typeof modelMetaSchema>

export const modelUpdateSchema = modelMetaSchema.partial()
export type ModelUpdate = z.input<typeof modelUpdateSchema>

export const modelListQuerySchema = catalogFilterSchema.extend({
  sort: z.enum(MODEL_SORTS).default('new'),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).default(0),
})
export type ModelListQuery = z.input<typeof modelListQuerySchema>

/** Eine Datei eines Modells (Teil, Bild, Slicer-Datei …) */
export type ModelFile = PartSummary

export interface ModelSummary {
  id: number
  title: string
  faction: string | null
  category: string | null
  scale: string | null
  tags: string[]
  unit: string | null
  utype: string | null
  era: string | null
  armour: string | null
  /** "Hochgeladen" oder oberster Ordner der importierten Bibliothek */
  folder: string | null
  source: string | null
  owner: { id: number; displayName: string }
  meshCount: number
  imageCount: number
  slicerCount: number
  /** wie viele Teile ich (der angemeldete Benutzer) als gedruckt / Favorit markiert habe */
  printedCount: number
  favouriteCount: number
  /** Teile, deren Auswertung noch läuft */
  pendingCount: number
  sizeBytes: number
  /** Adresse eines Vorschaubilds (gerendert oder erstes Bild), sonst null */
  previewUrl: string | null
  createdAt: string
  updatedAt: string
}

export interface ModelDetail extends ModelSummary {
  description: string | null
  files: ModelFile[]
  totalVolumeMl: number | null
  canEdit: boolean
  /** Hinweise zur Vollständigkeit (Köpfe ohne Körper, fehlende linke/rechte Seite …) */
  gaps: string[]
  /** andere Modelle, die genau dieselben Dateien enthalten */
  copies: { id: number; title: string }[]
}

export interface ModelList {
  total: number
  items: ModelSummary[]
}

export interface Facet {
  value: string
  count: number
}
export interface ModelFacets {
  factions: Facet[]
  categories: Facet[]
  scales: Facet[]
  folders: Facet[]
  utypes: Facet[]
  eras: Facet[]
  armours: Facet[]
  parts: Facet[]
  supports: Facet[]
  bases: Facet[]
  /** meine Markierungen: favourite, printed, painted, printed_unpainted, unprinted */
  mine: Facet[]
  checked: Facet[]
  owners: { id: number; displayName: string; count: number }[]
  total: number
  totals: { kits: number; parts: number; slicer: number; copiesPrinted: number; pending: number; errors: number }
}

export interface UploadResult {
  id: number
  files: number
  warnings: string[]
}
