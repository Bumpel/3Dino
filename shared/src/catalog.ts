/**
 * Der Katalog wie in der Desktop-App: Kits (= Modelle) bestehen aus Teilen (= Dateien).
 * Teiletyp, Supports, Basengröße usw. erkennt der Server aus Dateinamen und Maßen; Mitglieder können sie korrigieren.
 */
import { z } from 'zod'

/** Teiletypen. Die Werte sind englisch (kompatibel zur Desktop-App), die Anzeige nutzt PART_LABELS. */
export const PART_TYPES = [
  'Full model',
  'Head',
  'Torso',
  'Legs',
  'Arm',
  'Hand',
  'Shoulder pad',
  'Backpack',
  'Weapon',
  'Shield',
  'Banner',
  'Wings',
  'Cloth & cape',
  'Base',
  'Vehicle part',
  'Accessory',
  'Scenery',
] as const
export type PartType = (typeof PART_TYPES)[number]

export const PART_LABELS: Record<string, string> = {
  'Full model': 'Ganzes Modell',
  Head: 'Kopf',
  Torso: 'Torso',
  Legs: 'Beine',
  Arm: 'Arm',
  Hand: 'Hand',
  'Shoulder pad': 'Schulterpanzer',
  Backpack: 'Rucksack',
  Weapon: 'Waffe',
  Shield: 'Schild',
  Banner: 'Banner',
  Wings: 'Flügel',
  'Cloth & cape': 'Umhang & Stoff',
  Base: 'Base',
  'Vehicle part': 'Fahrzeugteil',
  Accessory: 'Zubehör',
  Scenery: 'Gelände',
}

export const SUPPORTS = ['presupported', 'unsupported'] as const
export const SUPPORT_LABELS: Record<string, string> = {
  presupported: 'Vorgestützt',
  unsupported: 'Ohne Supports',
  '(unknown)': 'Unbekannt',
}

/** Filter "meine": was ich selbst markiert habe */
export const MINE_FILTERS = ['favourite', 'printed', 'painted', 'printed_unpainted', 'unprinted'] as const
export const MINE_LABELS: Record<string, string> = {
  favourite: 'Favoriten',
  printed: 'Gedruckt',
  painted: 'Bemalt',
  printed_unpainted: 'Gedruckt, nicht bemalt',
  unprinted: 'Noch nicht gedruckt',
}
export const CHECKED_FILTERS = ['checked', 'unchecked', 'uncertain', 'flagged'] as const
export const CHECKED_LABELS: Record<string, string> = {
  checked: 'Mit eigenen Augen geprüft',
  unchecked: 'Noch nicht geprüft',
  uncertain: 'Noch unsicher',
  flagged: 'Gemeldet',
}

/** Bekannte Tags mit Bedeutung */
export const TAG_DO_NOT_PRINT = 'do not print'
export const TAG_CHECK_SIZE = 'check size'
export const TAG_UNCERTAIN = 'uncertain'

/** "(none)" filtert auf leere Werte */
export const catalogFilterSchema = z.object({
  q: z.string().trim().max(200).optional(),
  faction: z.string().max(100).optional(),
  category: z.string().max(100).optional(),
  scale: z.string().max(50).optional(),
  folder: z.string().max(200).optional(),
  utype: z.string().max(60).optional(),
  era: z.string().max(60).optional(),
  armour: z.string().max(120).optional(),
  part: z.string().max(40).optional(),
  base: z.string().max(30).optional(),
  support: z.enum(['presupported', 'unsupported', '(unknown)']).optional(),
  mine: z.enum(MINE_FILTERS).optional(),
  checked: z.enum(CHECKED_FILTERS).optional(),
  owner: z.coerce.number().int().positive().optional(),
})
export type CatalogFilter = z.input<typeof catalogFilterSchema>

export const PART_SORTS = ['name', 'size', 'new', 'tris', 'volume'] as const

export const partListQuerySchema = catalogFilterSchema.extend({
  kind: z.enum(['mesh', 'image', 'slicer', 'other']).optional(),
  model: z.coerce.number().int().positive().optional(),
  /** "1": auch exakte Kopien (gleiche Datei in einem anderen Kit) zeigen */
  copies: z.enum(['0', '1']).optional(),
  /** "1": nur druckbare Teile (ohne "do not print") */
  printable: z.enum(['0', '1']).optional(),
  sort: z.enum(PART_SORTS).default('name'),
  limit: z.coerce.number().int().min(1).max(500).default(120),
  offset: z.coerce.number().int().min(0).default(0),
})
export type PartListQuery = z.input<typeof partListQuerySchema>

export interface Mark {
  favourite: boolean
  printed: boolean
  painted: boolean
  qty: number
  note: string | null
}

export interface ScaleFixInfo {
  factor: number
  why: string
  fromMm: number | null
  toMm: number | null
  source: 'auto' | 'user'
}

/** Ein Teil (eine Datei) mit allem, was Listen und Kacheln brauchen */
export interface PartSummary {
  id: number
  modelId: number
  modelTitle: string
  faction: string | null
  category: string | null
  scale: string | null
  folder: string | null
  kind: 'mesh' | 'image' | 'slicer' | 'other'
  originalName: string
  /** Ordner innerhalb des Kits */
  dir: string
  /** bereinigter Anzeigename */
  title: string
  format: string
  sizeBytes: number
  position: number
  sha256: string
  part: string | null
  support: 'presupported' | 'unsupported' | null
  tags: string | null
  baseMm: string | null
  checked: boolean
  userEdited: boolean
  triangles: number | null
  size: { x: number; y: number; z: number } | null
  volumeMm3: number | null
  shells: number | null
  openEdges: number | null
  analysisError: string | null
  renderState: 'pending' | 'done' | 'error' | 'skipped'
  /** Vorschaubild (gerendert, Slicer-Vorschau oder das Bild selbst) */
  thumbUrl: string | null
  /** 6 Ansichten in einem Bild (3 × 2 Kacheln: Schräg, Vorne, Hinten / Links, Rechts, Oben) */
  sheetUrl: string | null
  /** Datei für den 3D-Viewer (bei Slicer-Dateien eine umgewandelte STL), sonst null */
  meshUrl: string | null
  meshFormat: 'stl' | 'obj' | '3mf' | null
  downloadUrl: string
  flag: { note: string | null; suggestedPart: string | null } | null
  scaleFix: ScaleFixInfo | null
  /** meine Markierung */
  mark: Mark | null
  inPrintList: boolean
  /** dieselbe Datei liegt schon in einem älteren Kit */
  isCopy: boolean
  photoUrl: string | null
}

export interface PartList {
  total: number
  items: PartSummary[]
}

export interface PrintLogEntry {
  id: number
  fileSha: string
  fileId: number | null
  fileName: string
  modelTitle: string | null
  date: string
  result: 'ok' | 'failed'
  resin: string | null
  settings: string | null
  note: string | null
  fixed: boolean
}

export interface Photo {
  id: number
  url: string
  fileSha: string
  fileId: number | null
  owner: { id: number; displayName: string }
  createdAt: string
  canDelete: boolean
}

export interface RecipeRef {
  id: number
  name: string
}

export interface PartDetail extends PartSummary {
  model: { id: number; title: string; ownerId: number; source: string | null }
  canEdit: boolean
  /** genau dieselbe Datei an anderer Stelle */
  sameFile: { id: number; originalName: string; dir: string; modelId: number; modelTitle: string }[]
  /** gleicher Dateiname, aber anderer Inhalt: nicht dasselbe Modell! */
  sameName: { id: number; originalName: string; modelTitle: string }[]
  /** dasselbe Modell in anderen Fassungen (vorgestützt, repariert, hohl …) */
  versions: PartSummary[]
  log: PrintLogEntry[]
  photos: Photo[]
  recipe: { linked: number | null; faction: RecipeRef[]; all: RecipeRef[] }
}

export const markInputSchema = z.object({
  fileId: z.number().int().positive(),
  favourite: z.boolean().optional(),
  printed: z.boolean().optional(),
  painted: z.boolean().optional(),
  qty: z.number().int().min(0).max(9999).optional(),
  note: z.string().max(500).nullish(),
})
export type MarkInput = z.input<typeof markInputSchema>

const nullableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)

export const partUpdateSchema = z.object({
  title: nullableText(200).optional(),
  part: z
    .enum(PART_TYPES)
    .nullish()
    .transform((v) => v ?? null)
    .optional(),
  support: z
    .enum(SUPPORTS)
    .nullish()
    .transform((v) => v ?? null)
    .optional(),
  tags: nullableText(300).optional(),
  checked: z.boolean().optional(),
})
export type PartUpdate = z.input<typeof partUpdateSchema>

export const flagInputSchema = z.object({
  note: nullableText(300),
  suggestedPart: z
    .enum(PART_TYPES)
    .nullish()
    .transform((v) => v ?? null),
})
export type FlagInput = z.input<typeof flagInputSchema>

export interface FlagEntry {
  id: number
  fileSha: string
  file: PartSummary | null
  user: { id: number; displayName: string }
  note: string | null
  suggestedPart: string | null
  status: 'open' | 'applied' | 'dismissed'
  createdAt: string
}

/** Größe von Hand festlegen: factor 1 = die Datei hat schon die richtige Größe */
export const userScaleSchema = z.object({
  items: z
    .array(z.object({ fileId: z.number().int().positive(), factor: z.number().positive().max(1000) }))
    .min(1)
    .max(500),
})
