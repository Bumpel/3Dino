import { describe, expect, it } from 'vitest'
import { Bin, nearestMini, plan, saneSettings } from '../src/index.ts'

const item = (id: number, x: number, y: number, z: number) => ({
  id,
  title: `#${id}`,
  size: { x, y, z },
  volumeMm3: 1000,
  scaleFactor: null,
})

describe('Plattenplaner', () => {
  it('Bin legt Rechtecke ohne Überlappung', () => {
    const b = new Bin(100, 100)
    for (let i = 0; i < 4; i++) {
      const r = b.find(50, 50)
      expect(r).not.toBeNull()
      if (r) b.place({ ...r, job: {} as never })
    }
    expect(b.find(10, 10)).toBeNull()
  })

  it('verteilt auf Platten, meldet zu Große und Unbekannte', () => {
    const items = [item(1, 50, 50, 40), item(2, 50, 50, 40), item(3, 500, 10, 10), { ...item(4, 1, 1, 1), size: null }]
    const r = plan(items, { x: 110, y: 60, z: 100 }, { margin: 0, spacing: 0, qty: { '1': 2 } })
    expect(r.count).toBe(3)
    expect(r.plates).toHaveLength(2)
    expect(r.tooBig.map((t) => t.m.id)).toEqual([3])
    expect(r.unknown.map((t) => t.m.id)).toEqual([4])
    expect(r.plates[0]?.ml).toBeCloseTo(2)
  })

  it('zu hohe Teile werden erkannt, liegend passen sie', () => {
    const items = [item(1, 10, 10, 150)]
    expect(plan(items, { x: 200, y: 120, z: 100 }, {}).tooBigCount).toBe(1)
    expect(plan(items, { x: 200, y: 120, z: 100 }, { orient: 'flat' }).count).toBe(1)
  })

  it('unsinnige Einstellungen werden ersetzt', () => {
    const s = saneSettings({ margin: -5, spacing: Number.NaN, layer: 0 })
    expect([s.margin, s.spacing, s.layer]).toEqual([0, 2, 0.01])
  })

  it('nächste Referenzfigur', () => {
    expect(nearestMini({ x: 30, y: 30, z: 54 })?.ref.id).toBe('termie')
    expect(nearestMini(null)).toBeNull()
  })
})
