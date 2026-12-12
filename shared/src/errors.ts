import { z } from 'zod'

/** Fehlercodes, die das Backend verschickt. Das Frontend kann darauf gezielt reagieren. */
export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'TOO_MANY_ATTEMPTS',
  'FORBIDDEN',
  'NOT_FOUND',
  'USERNAME_TAKEN',
  'LAST_ADMIN',
  'WRONG_PASSWORD',
  'WEAK_PASSWORD',
  'UNSUPPORTED_FILE',
  'FILE_TOO_LARGE',
  'BAD_REQUEST',
  'PRICE_CHECK_RUNNING',
  'INTERNAL',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  }),
})
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>
export type ApiErrorDetail = NonNullable<ApiErrorBody['error']['details']>[number]
