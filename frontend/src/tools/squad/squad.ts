/** Squad-Bauer (Port aus app/static/hobby.js): Mitglieder aus den Teilen mehrerer Kits zusammenwürfeln */
import type { PartSummary } from '@3dino/shared'

export const HEAVY =
  /heavy|melta|plasma|flamer|lascannon|missile|autocannon|multi|gatling|minigun|volkite|launcher|combi/i
/** Teiletyp und Slot je Mitglied */
export const SQUAD_SLOTS: [string, string][] = [
  ['Legs', 'legs'],
  ['Torso', 'torso'],
  ['Head', 'head'],
  ['Arm', 'armR'],
  ['Arm', 'armL'],
  ['Backpack', 'backpack'],
  ['Shoulder pad', 'padR'],
  ['Shoulder pad', 'padL'],
]

export interface Member {
  label: string
  heavy: boolean
  parts: Record<string, PartSummary>
}
export interface Squad {
  name: string
  pools: Record<string, PartSummary[]>
  used: Record<string, Set<number>>
  members: Member[]
}

export function shuffled<T>(a: T[], random = Math.random): T[] {
  const b = [...a]
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[b[i], b[j]] = [b[j] as T, b[i] as T]
  }
  return b
}

/** Nimmt ein noch unbenutztes Teil; erst wenn alle verbraucht sind, wiederholt es sich */
export function draw(pool: PartSummary[], used: Set<number>, random = Math.random): PartSummary | null {
  const free = pool.filter((m) => !used.has(m.id))
  const list = free.length ? free : pool
  if (!list.length) return null
  const m = list[Math.floor(random() * list.length)] as PartSummary
  used.add(m.id)
  return m
}

export function makeMember(squad: Squad, i: number, heavy: boolean, random = Math.random): Member {
  const m: Member = { label: `${squad.name} ${String(i + 1).padStart(2, '0')}`, heavy, parts: {} }
  for (const [part, slot] of SQUAD_SLOTS) {
    let pool = squad.pools[part] ?? []
    if (slot === 'armR' && part === 'Arm') {
      const name = (x: PartSummary) => x.originalName.split('/').pop() ?? ''
      const hv = pool.filter((x) => HEAVY.test(name(x)))
      const pv = pool.filter((x) => !HEAVY.test(name(x)))
      pool = heavy && hv.length ? hv : pv.length ? pv : pool
    }
    squad.used[slot] ??= new Set()
    const got = draw(pool, squad.used[slot] as Set<number>, random)
    if (got) m.parts[slot] = got
  }
  return m
}

export function buildSquad(
  name: string,
  items: PartSummary[],
  size: number,
  heavyCount: number,
  random = Math.random,
): { squad: Squad; missing: string[] } {
  const pools: Record<string, PartSummary[]> = {}
  for (const m of shuffled(items, random)) {
    if (!m.part) continue
    pools[m.part] ??= []
    pools[m.part]?.push(m)
  }
  const missing = ['Legs', 'Torso', 'Head', 'Arm'].filter((p) => !pools[p])
  const squad: Squad = { name: name || 'Squad', pools, used: {}, members: [] }
  const hv = Math.min(heavyCount, size)
  for (let i = 0; i < size; i++) squad.members.push(makeMember(squad, i, i >= size - hv, random))
  return { squad, missing }
}

/** Wie viele Teile mehrfach vorkommen (weil die Kits zu wenige haben) */
export function repeats(squad: Squad): number {
  const counts = new Map<number, number>()
  for (const m of squad.members) for (const p of Object.values(m.parts)) counts.set(p.id, (counts.get(p.id) ?? 0) + 1)
  return [...counts.values()].filter((n) => n > 1).length
}
