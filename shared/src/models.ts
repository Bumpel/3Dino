import { z } from 'zod'

export const MESH_FORMATS = ['stl', 'obj', '3mf'] as const
export const IMAGE_FORMATS = ['png', 'jpg', 'jpeg', 'webp'] as const
export type MeshFormat = (typeof MESH_FORMATS)[number]
export const MODEL_UPLOAD_EXTENSIONS = [...MESH_FORMATS, ...IMAGE_FORMATS, 'zip'] as const

export const MODEL_SORTS = ['new', 'old', 'name', 'updated'] as const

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
})
export type ModelMeta = z.input<typeof modelMetaSchema>

export const modelUpdateSchema = modelMetaSchema.partial()
export type ModelUpdate = z.input<typeof modelUpdateSchema>

export const modelListQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  faction: z.string().max(100).optional(),
  category: z.string().max(100).optional(),
  owner: z.coerce.number().int().positive().optional(),
  sort: z.enum(MODEL_SORTS).default('new'),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  offset: z.coerce.number().int().min(0).default(0),
})
export type ModelListQuery = z.input<typeof modelListQuerySchema>

export interface ModelFile {
  id: number
  kind: 'mesh' | 'image'
  originalName: string
  format: string
  sizeBytes: number
  position: number
  triangles: number | null
  size: { x: number; y: number; z: number } | null
  volumeMm3: number | null
  analysisError: string | null
}

export interface ModelSummary {
  id: number
  title: string
  faction: string | null
  category: string | null
  scale: string | null
  tags: string[]
  owner: { id: number; displayName: string }
  meshCount: number
  imageCount: number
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
  owners: { id: number; displayName: string; count: number }[]
  total: number
}

export interface UploadResult {
  id: number
  files: number
  warnings: string[]
}
