import type { PartSummary } from '@3dino/shared'
import { describe, expect, it } from 'vitest'
import { buildSquad, draw, repeats } from './squad.ts'

let n = 0
const part = (p: string, name = `${p}_${n}.stl`) => ({ id: ++n, part: p, originalName: name }) as PartSummary
// fester Zufall, damit der Test immer gleich läuft
const seeded = () => {
  let s = 42
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}

describe('Squad-Bauer', () => {
  it('nimmt erst alle Teile, bevor sich eins wiederholt', () => {
    const pool = [part('Head'), part('Head')]
    const used = new Set<number>()
    const a = draw(pool, used)
    const b = draw(pool, used)
    expect(a?.id).not.toBe(b?.id)
    expect(draw(pool, used)).not.toBeNull()
    expect(draw([], new Set())).toBeNull()
  })

  it('baut Mitglieder, schwere Waffen an die letzten, meldet fehlende Teiletypen', () => {
    const items = [
      part('Legs'),
      part('Legs'),
      part('Torso'),
      part('Torso'),
      part('Arm', 'arm_bolter.stl'),
      part('Arm', 'arm_lascannon.stl'),
      part('Arm', 'arm_sword.stl'),
    ]
    const { squad, missing } = buildSquad('Trupp', items, 3, 1, seeded())
    expect(missing).toEqual(['Head'])
    expect(squad.members.map((m) => m.label)).toEqual(['Trupp 01', 'Trupp 02', 'Trupp 03'])
    expect(squad.members[2]?.heavy).toBe(true)
    expect(squad.members[2]?.parts.armR?.originalName).toBe('arm_lascannon.stl')
    expect(squad.members[0]?.parts.armR?.originalName).not.toBe('arm_lascannon.stl')
    expect(repeats(squad)).toBeGreaterThan(0) // 3 Mitglieder, nur 2 Beine
  })
})
