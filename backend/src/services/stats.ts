export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  if (!s.length) return Number.NaN
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2
}
