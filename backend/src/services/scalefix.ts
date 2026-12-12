/**
 * Größenkorrektur für Dateien in falschen Einheiten (Port von pipeline/scale_fix.py).
 * Hinweise der Reihe nach: ein gleiches Teil in richtiger Größe im selben Kit, eine Base mit Größe im Namen,
 * ein sauberer Einheitenfaktor gegenüber ähnlichen Teilen, sonst eine Schätzung.
 * Geändert wird nichts an den Dateien: Der Faktor wird beim Export oder im Plattenplaner angewendet, wenn man es will.
 */
import { median } from './stats.ts'

export interface ScaleCandidate {
  sha256: string
  name: string
  part: string | null
  triangles: number | null
  size: { x: number; y: number; z: number }
  /** von der Erkennung oder von Hand als "Größe prüfen" markiert */
  flagged: boolean
}

export interface ScaleFix {
  sha256: string
  factor: number
  why: string
  fromMm: number
  toMm: number
}

const CLEAN = [0.01, 0.1, 10, 100, 1 / 25.4, 25.4, 0.5, 2]
const TOL = 0.25

const big = (r: ScaleCandidate) => Math.max(r.size.x, r.size.y, r.size.z)
const shape = (r: ScaleCandidate) => {
  const a = [r.size.x, r.size.y, r.size.z].sort((p, q) => p - q) as [number, number, number]
  return [a[0] / Math.max(a[2], 1e-9), a[1] / Math.max(a[2], 1e-9)]
}
const stated = (r: ScaleCandidate) => {
  const m = /(\d{2,3}) ?mm/.exec(r.name.toLowerCase())
  return m?.[1] && r.part === 'Base' ? Number(m[1]) : null
}
const clean = (raw: number) => CLEAN.find((c) => Math.abs(raw / c - 1) < TOL) ?? null

/** Faktoren für alle markierten Dateien eines Kits */
export function computeScaleFixes(items: ScaleCandidate[]): ScaleFix[] {
  const flagged = items.filter((r) => r.flagged)
  if (!flagged.length) return []
  const good = items.filter((r) => !r.flagged)
  const fixes = new Map<string, { factor: number; why: string; r: ScaleCandidate }>()
  // Alles im Kit ist falsch: eine Base mit Größe im Namen verrät den Einheitenfehler des ganzen Kits
  const ratios = flagged
    .map((r) => (stated(r) ? (stated(r) as number) / big(r) : null))
    .filter((x): x is number => x !== null)
  const unit = ratios.length ? clean(median(ratios)) : null
  if (unit && good.length < flagged.length) {
    const named = flagged.find((r) => stated(r))
    for (const r of flagged) {
      fixes.set(r.sha256, {
        factor: unit,
        why: `eine Base in diesem Kit heißt ${stated(named as ScaleCandidate)} mm und ist falsch gespeichert, deshalb ist das ganze Kit um diesen Faktor verschoben`,
        r,
      })
    }
  } else {
    const byPart = new Map<string, ScaleCandidate[]>()
    for (const r of flagged) {
      const twin = good.find(
        (p) =>
          p.triangles !== null &&
          p.triangles === r.triangles &&
          Math.abs((shape(p)[0] ?? 0) - (shape(r)[0] ?? 0)) < 0.01 &&
          Math.abs((shape(p)[1] ?? 0) - (shape(r)[1] ?? 0)) < 0.01,
      )
      if (twin)
        fixes.set(r.sha256, {
          factor: big(twin) / big(r),
          why: `dasselbe Modell liegt in richtiger Größe in diesem Kit (${twin.name})`,
          r,
        })
      else if (stated(r))
        fixes.set(r.sha256, { factor: (stated(r) as number) / big(r), why: `der Dateiname sagt ${stated(r)} mm`, r })
      else byPart.set(r.part ?? '', [...(byPart.get(r.part ?? '') ?? []), r])
    }
    for (const [part, group] of byPart) {
      const same = good.filter((p) => (p.part ?? '') === part).map(big)
      if (!same.length) continue
      const med = median(same)
      const raw = med / median(group.map(big))
      const c = clean(raw)
      let why: string
      if (c)
        why = `ein sauberer Einheitenfaktor passend zu ${same.length} ähnlichen Teilen in diesem Kit (etwa ${Math.round(med)} mm)`
      else if (Math.abs(raw - 1) > 0.5)
        why = `eine Schätzung aus ${same.length} ähnlichen Teilen in diesem Kit (etwa ${Math.round(med)} mm)`
      else continue
      for (const r of group) fixes.set(r.sha256, { factor: c ?? raw, why, r })
    }
  }
  return [...fixes.entries()].map(([sha256, { factor, why, r }]) => ({
    sha256,
    factor: Math.round(factor * 100000) / 100000,
    why,
    fromMm: Math.round(big(r) * 10) / 10,
    toMm: Math.round(big(r) * factor * 10) / 10,
  }))
}
