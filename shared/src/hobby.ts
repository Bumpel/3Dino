/** Die Hobby-Seite: Druckliste, Listen, Druck-Log, Fotos, Farbrezepte, Armeelisten, Gesucht, Einstellungen */
import { z } from 'zod'
import type { PartSummary, RecipeRef } from './catalog.ts'

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null)
const name = (fallback: string) =>
  z
    .string()
    .trim()
    .max(90)
    .nullish()
    .transform((v) => v || fallback)
const ids = z.array(z.number().int().positive()).min(1).max(2000)

// ── Druckliste ─────────────────────────────────────────────────────────────
export const printListChangeSchema = z.object({ fileIds: ids })
export const exportSchema = z.object({
  fileIds: ids,
  name: name('Druckauftrag'),
  /** Größenkorrekturen beim Export anwenden (STL wird skaliert, sonst Hinweis im print_job.txt) */
  fixScale: z.boolean().default(false),
})
export type ExportInput = z.input<typeof exportSchema>

// ── Listen (Auswahl, Kitbash, Squad) ──────────────────────────────────────
export const LIST_KINDS = ['selection', 'kitbash', 'squad'] as const
export type ListKind = (typeof LIST_KINDS)[number]

/** Ein Eintrag: welche Datei, dazu je nach Art Zusatzdaten (Slot, Matrix, Mitglied …) */
export const listItemSchema = z
  .object({ fileId: z.number().int().positive() })
  .catchall(z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.number())]))
export const listSaveSchema = z.object({
  id: z.number().int().positive().optional(),
  name: name('Ohne Namen'),
  kind: z.enum(LIST_KINDS).default('selection'),
  items: z.array(listItemSchema).max(2000),
  /** z. B. Kamera, Maßstabsfigur, Squad-Einstellungen */
  extra: z.record(z.string(), z.unknown()).nullish(),
  /** PNG als data:-URL (Vorschaubild des Kitbash) */
  thumbnail: z
    .string()
    .max(4_000_000)
    .regex(/^data:image\/png;base64,/)
    .nullish(),
})
export type ListSave = z.input<typeof listSaveSchema>

export interface ListSummary {
  id: number
  name: string
  kind: ListKind
  count: number
  thumbUrl: string | null
  /** Vorschau des ersten Teils, wenn es kein eigenes Bild gibt */
  firstThumbUrl: string | null
  updatedAt: string
}
export interface ListDetail extends ListSummary {
  items: { fileId: number; part: PartSummary; [extra: string]: unknown }[]
  /** Einträge, deren Datei es nicht mehr gibt */
  missing: number
  extra: Record<string, unknown> | null
}

// ── Druck-Log ─────────────────────────────────────────────────────────────
export const PRINT_RESULTS = ['ok', 'failed'] as const
export const logInputSchema = z.object({
  fileIds: ids,
  date: z.iso.date().optional(),
  result: z.enum(PRINT_RESULTS).default('ok'),
  resin: text(120),
  settings: text(200),
  note: text(500),
})
export type LogInput = z.input<typeof logInputSchema>

// ── Farbrezepte ───────────────────────────────────────────────────────────
export const recipeSchema = z.object({
  name: name('Ohne Namen'),
  faction: text(100),
  paints: z.string().trim().max(4000).default(''),
  steps: z.string().trim().max(8000).default(''),
})
export type RecipeInput = z.input<typeof recipeSchema>
export interface Recipe extends RecipeRef {
  faction: string | null
  paints: string
  steps: string
  models: number
  updatedAt: string
}
export const recipeLinkSchema = z.object({
  fileId: z.number().int().positive(),
  recipeId: z.number().int().positive().nullable(),
})

// ── Armeelisten ───────────────────────────────────────────────────────────
export const ROSTER_ROLES = [
  'HQ',
  'Troops',
  'Elites',
  'Fast Attack',
  'Heavy Support',
  'Transport',
  'Flyer',
  'Other',
] as const
export const ROSTER_ROLE_LABELS: Record<string, string> = {
  HQ: 'HQ',
  Troops: 'Standard',
  Elites: 'Elite',
  'Fast Attack': 'Sturm',
  'Heavy Support': 'Unterstützung',
  Transport: 'Transporter',
  Flyer: 'Flieger',
  Other: 'Sonstiges',
}
export const rosterSchema = z.object({
  name: name('Meine Armee'),
  faction: text(100),
  units: z
    .array(
      z.object({
        role: z.enum(ROSTER_ROLES).catch('Other'),
        name: z.string().trim().max(90),
        want: z.number().int().min(0).max(999).default(1),
      }),
    )
    .max(200)
    .transform((u) => u.filter((x) => x.name)),
})
export type RosterInput = z.input<typeof rosterSchema>
export interface RosterUnit {
  role: (typeof ROSTER_ROLES)[number]
  name: string
  want: number
  /** passende Kits in der Bibliothek, gedruckte und bemalte Exemplare (aus meinen Markierungen) */
  kits: number
  have: number
  painted: number
}
export interface Roster {
  id: number
  name: string
  faction: string | null
  units: RosterUnit[]
}

// ── Gesucht ───────────────────────────────────────────────────────────────
export const wantedSchema = z.object({ name: z.string().trim().min(1).max(90), note: text(300) })
export interface Wanted {
  id: number
  name: string
  note: string | null
  /** passende Kits in der Bibliothek */
  kits: { id: number; title: string; previewUrl: string | null }[]
  /** neu dazugekommen, seit ich zuletzt nachgesehen habe */
  newCount: number
}

// ── Meine Armee ───────────────────────────────────────────────────────────
export interface ArmyRow {
  faction: string
  models: number
  copies: number
  painted: number
  paintedCopies: number
}

// ── Baukasten (Kitbash, Squad, Zufall, Vorschläge) ────────────────────────
export const kitbashExportSchema = z.object({
  name: name('Kitbash'),
  parts: z
    .array(
      z.object({
        fileId: z.number().int().positive(),
        slot: z.string().max(40).default('part'),
        /** 4×4-Matrix spaltenweise wie in three.js (Matrix4.elements) */
        matrix: z.array(z.number()).length(16),
      }),
    )
    .min(1)
    .max(200),
})
export type KitbashExport = z.input<typeof kitbashExportSchema>

export const squadExportSchema = z.object({
  name: name('Squad'),
  fixScale: z.boolean().default(false),
  members: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        fileIds: z.array(z.number().int().positive()).max(60),
        /** wie oft eine Datei gedruckt werden soll (Standard 1) */
        counts: z.record(z.string(), z.number().int().min(1).max(99)).optional(),
      }),
    )
    .min(1)
    .max(60),
})
export type SquadExport = z.input<typeof squadExportSchema>

export interface Suggestion extends PartSummary {
  why: string
}

export interface Socket {
  c: [number, number, number]
  n: [number, number, number]
  r: number
}

/** Einstellungen, die der Server pro Benutzer speichert (Schlüssel frei wählbar, Wert JSON) */
export const settingKeySchema = z.string().regex(/^[a-z0-9:_.-]{1,100}$/)
