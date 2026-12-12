import { nearestMini } from '@3dino/shared'

/** "Etwa so groß wie ein Space Marine" bzw. "1,32× ein Terminator (54 mm)" */
export function realSize(size: { x: number; y: number; z: number } | null, factor = 1): string {
  const n = nearestMini(size, factor)
  if (!n) return ''
  const r = n.ratio
  return r >= 0.93 && r <= 1.07
    ? `Etwa so groß wie ein ${n.ref.name}`
    : `${r.toLocaleString('de-DE', { maximumFractionDigits: 2 })}× so groß wie ein ${n.ref.name} (${n.ref.h} mm)`
}
