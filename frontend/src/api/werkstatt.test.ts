import { describe, expect, it } from 'vitest'
import { undoChange } from './werkstatt.ts'

const mark = (m: Partial<{ favourite: boolean; printed: boolean; painted: boolean; qty: number }>) => ({
  favourite: false,
  printed: false,
  painted: false,
  qty: 0,
  note: null,
  ...m,
})

describe('Rückgängig für Markierungen', () => {
  it('nimmt nur zurück, was die Aktion geändert hat', () => {
    expect(undoChange(mark({ printed: true, qty: 2 }), { painted: true })).toEqual({ painted: false })
    expect(undoChange(mark({}), { favourite: true })).toEqual({ favourite: false })
  })
  it('"bemalt" ohne vorher gedruckt nimmt auch "gedruckt" zurück', () => {
    expect(undoChange(mark({}), { painted: true })).toEqual({ painted: false, printed: false })
  })
  it('"nicht gedruckt" bringt Menge und "bemalt" zurück', () => {
    expect(undoChange(mark({ printed: true, painted: true, qty: 3 }), { printed: false })).toEqual({
      printed: true,
      qty: 3,
      painted: true,
    })
  })
})
