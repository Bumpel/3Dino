import type { z } from 'zod'

/**
 * Macht aus einem Zod-Schema die Prüffunktion für @mantine/form: Fehler stehen dann direkt am Feld.
 * Dieselben Schemas prüft auch das Backend (aus @3dino/shared).
 */
export function zodValidate<T extends z.ZodType>(schema: T) {
  return (values: unknown): Record<string, string> => {
    const result = schema.safeParse(values)
    if (result.success) return {}
    const errors: Record<string, string> = {}
    for (const issue of result.error.issues) {
      const key = issue.path.join('.')
      errors[key] ??= issue.message
    }
    return errors
  }
}
