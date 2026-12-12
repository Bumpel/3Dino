import { z } from 'zod'

export const ROLES = ['admin', 'user'] as const
export type Role = (typeof ROLES)[number]
export const roleSchema = z.enum(ROLES)

export const PASSWORD_MIN = 10
export const PASSWORD_MAX = 128

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'mindestens 3 Zeichen')
  .max(32, 'höchstens 32 Zeichen')
  .regex(
    /^[a-z0-9][a-z0-9_.-]*$/,
    'nur a-z, 0-9, Punkt, Minus und Unterstrich; am Anfang ein Buchstabe oder eine Ziffer',
  )

export const displayNameSchema = z.string().trim().min(1, 'darf nicht leer sein').max(60, 'höchstens 60 Zeichen')
export const emailSchema = z
  .union([z.literal(''), z.email('keine gültige E-Mail-Adresse').max(200)])
  .nullish()
  .transform((v) => v || null)
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `mindestens ${PASSWORD_MIN} Zeichen`)
  .max(PASSWORD_MAX, `höchstens ${PASSWORD_MAX} Zeichen`)

export const userCreateSchema = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  email: emailSchema,
  role: roleSchema.default('user'),
  password: passwordSchema,
})
export type UserCreate = z.input<typeof userCreateSchema>

export const userUpdateSchema = z.object({
  displayName: displayNameSchema.optional(),
  email: emailSchema.optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
})
export type UserUpdate = z.input<typeof userUpdateSchema>

export const profileUpdateSchema = z.object({
  displayName: displayNameSchema.optional(),
  email: emailSchema.optional(),
})
export type ProfileUpdate = z.input<typeof profileUpdateSchema>

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'bitte das bisherige Passwort eingeben'),
  newPassword: passwordSchema,
})
export type PasswordChange = z.infer<typeof passwordChangeSchema>

export const passwordResetSchema = z.object({ password: passwordSchema })

export const loginSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(PASSWORD_MAX),
})
export type Login = z.infer<typeof loginSchema>

/** So sieht ein Benutzer in jeder API-Antwort aus. Das Passwort (bzw. sein Hash) ist nie dabei. */
export interface User {
  id: number
  username: string
  displayName: string
  email: string | null
  role: Role
  isActive: boolean
  createdAt: string
  lastLoginAt: string | null
}

export interface GroupMember {
  id: number
  username: string
  displayName: string
  role: Role
  models: number
  documents: number
  openWishes: number
}
