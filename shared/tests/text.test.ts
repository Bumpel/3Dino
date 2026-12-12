import { describe, expect, it } from 'vitest'
import {
  currencyFromText,
  folderFromDirname,
  hostOf,
  normalizeFolder,
  parsePrice,
  titleFromFilename,
} from '../src/text.ts'
import { usernameSchema } from '../src/users.ts'
import { priceInputSchema, wishItemInputSchema } from '../src/wishlist.ts'

describe('titleFromFilename', () => {
  it('macht aus Dateinamen lesbare Titel', () => {
    expect(titleFromFilename('Night_Lords-Raptor_v2.stl')).toBe('Night Lords Raptor v2')
    expect(titleFromFilename('Kit/heads/kopf.final.obj')).toBe('kopf final')
  })
})

describe('folderFromDirname', () => {
  it('entfernt führende Nummern', () => {
    expect(folderFromDirname('1_Regeln')).toBe('Regeln')
    expect(folderFromDirname('2_Night_Lords')).toBe('Night Lords')
    expect(folderFromDirname('Extras')).toBe('Extras')
  })
  it('normalisiert Ordnerpfade', () => {
    expect(normalizeFolder('  Regeln // Kern  ')).toBe('Regeln/Kern')
  })
})

describe('parsePrice', () => {
  it.each([
    ['12,79 €', 12.79],
    ['£10.00', 10],
    ['1.234,50', 1234.5],
    ['1,234.50', 1234.5],
    ['ab 9,99 EUR', 9.99],
    ['EUR 1.299', 1299],
    ['0.75', 0.75],
    ['14,25 €', 14.25],
  ])('%s -> %d', (text, value) => {
    expect(parsePrice(text)).toBe(value)
  })
  it('gibt null ohne Zahl zurück', () => {
    expect(parsePrice('kostenlos')).toBeNull()
  })
})

describe('currencyFromText / hostOf', () => {
  it('erkennt Währungen', () => {
    expect(currencyFromText('£10.00')).toBe('GBP')
    expect(currencyFromText('12,79 €')).toBe('EUR')
    expect(currencyFromText('12.00 USD')).toBe('USD')
    expect(currencyFromText('12')).toBeNull()
  })
  it('liest Hosts', () => {
    expect(hostOf('https://www.archiesforge.co.uk/products/x')).toBe('archiesforge.co.uk')
    expect(hostOf('kaputt')).toBeNull()
  })
})

describe('Schemas', () => {
  it('Benutzernamen werden klein geschrieben', () => {
    expect(usernameSchema.parse(' Anna ')).toBe('anna')
    expect(usernameSchema.safeParse('A B').success).toBe(false)
  })
  it('Preise akzeptieren Komma', () => {
    expect(priceInputSchema.parse('12,5')).toBe(12.5)
    expect(priceInputSchema.parse('')).toBeNull()
    expect(priceInputSchema.safeParse('abc').success).toBe(false)
  })
  it('Wunsch-URLs nur http(s)', () => {
    expect(wishItemInputSchema.safeParse({ name: 'x', url: 'javascript:alert(1)' }).success).toBe(false)
    expect(wishItemInputSchema.parse({ name: 'x', url: '' }).url).toBeNull()
  })
})
