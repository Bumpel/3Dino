/** Sonderzeichen für LIKE/ILIKE entschärfen: "100%" soll nach "100%" suchen, nicht nach "100 und irgendwas". */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`)
}
