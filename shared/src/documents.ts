import { z } from 'zod'

export const DOCUMENT_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'txt', 'md'] as const

export const documentUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  folder: z.string().trim().max(200).optional(),
  description: z.string().trim().max(4000).nullish(),
})
export type DocumentUpdate = z.input<typeof documentUpdateSchema>

export interface DocumentItem {
  id: number
  folder: string
  title: string
  description: string | null
  originalName: string
  contentType: string
  sizeBytes: number
  uploadedBy: { id: number; displayName: string }
  createdAt: string
  updatedAt: string
  canEdit: boolean
}
