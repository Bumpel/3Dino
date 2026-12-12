import { userCreateSchema } from '@3dino/shared'
import { describe, expect, it } from 'vitest'
import { formatBytes, formatMoney, formatSize } from './format.ts'
import { zodValidate } from './forms.ts'

describe('Formatierung', () => {
  it('Geld auf Deutsch', () => {
    expect(formatMoney(12.79)).toBe('12,79 €')
    expect(formatMoney(10, 'GBP')).toBe('10,00 £')
    expect(formatMoney(null)).toBe('–')
  })
  it('Maße und Größen', () => {
    expect(formatSize({ x: 32, y: 114.4, z: 24.25 })).toBe('32,0 × 114 × 24,3 mm')
    expect(formatBytes(134_484)).toBe('134 KB')
    expect(formatBytes(2_500_000)).toBe('2,5 MB')
  })
})

describe('zodValidate', () => {
  it('liefert Fehler am Feld', () => {
    const errors = zodValidate(userCreateSchema)({ username: 'A B', displayName: '', password: 'kurz' })
    expect(Object.keys(errors).sort()).toEqual(['displayName', 'password', 'username'])
  })
})
