/** Dateitypen am Inhalt erkennen ("magic bytes"), nicht nur an der Endung oder dem Typ, den der Browser schickt. */

const startsWith = (head: Buffer, bytes: number[], offset = 0) => bytes.every((b, i) => head[offset + i] === b)

export function looksLikePdf(head: Buffer): boolean {
  return head.subarray(0, 5).toString('latin1') === '%PDF-'
}
export function looksLikePng(head: Buffer): boolean {
  return startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
}
export function looksLikeJpeg(head: Buffer): boolean {
  return startsWith(head, [0xff, 0xd8, 0xff])
}
export function looksLikeWebp(head: Buffer): boolean {
  return head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP'
}
export function looksLikeZip(head: Buffer): boolean {
  return startsWith(head, [0x50, 0x4b, 0x03, 0x04]) || startsWith(head, [0x50, 0x4b, 0x05, 0x06])
}
/** Text: keine Nullbytes in den ersten Bytes */
export function looksLikeText(head: Buffer): boolean {
  return !head.includes(0)
}

export function extensionOf(name: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(name)
  return m?.[1]?.toLowerCase() ?? ''
}

/** Nur den Dateinamen ohne Pfad und Steuerzeichen, für Anzeige und Download-Namen */
export function cleanFilename(name: string): string {
  const base = name.replace(/\\/g, '/').split('/').pop() ?? ''
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Steuerzeichen sollen entfernt werden
  const clean = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim()
  return clean.slice(0, 200) || 'datei'
}

export interface ImageCheck {
  format: 'png' | 'jpg' | 'webp'
  contentType: string
}

export function detectImage(head: Buffer): ImageCheck | null {
  if (looksLikePng(head)) return { format: 'png', contentType: 'image/png' }
  if (looksLikeJpeg(head)) return { format: 'jpg', contentType: 'image/jpeg' }
  if (looksLikeWebp(head)) return { format: 'webp', contentType: 'image/webp' }
  return null
}
