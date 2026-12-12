/**
 * Echte Zahlen für Plattenplaner und Größenvergleich (aus der Desktop-App übernommen).
 * ok: true = von einer veröffentlichten Quelle bestätigt (Nov. 2026), false = aus dem Gedächtnis oder widersprüchlich.
 */
export interface Printer {
  id: string
  group: string
  name: string
  x: number
  y: number
  z: number
  ok: boolean
}

export const PRINTERS: Printer[] = [
  { id: 'jupiter2', group: 'Elegoo', name: 'Jupiter 2', x: 302.4, y: 161.98, z: 300, ok: true },
  { id: 'jupiter', group: 'Elegoo', name: 'Jupiter', x: 277, y: 156, z: 300, ok: true },
  { id: 's4u16', group: 'Elegoo', name: 'Saturn 4 Ultra 16K', x: 211.68, y: 118.37, z: 220, ok: true },
  { id: 's4u', group: 'Elegoo', name: 'Saturn 4 Ultra 12K', x: 218.88, y: 122.88, z: 220, ok: true },
  { id: 's4', group: 'Elegoo', name: 'Saturn 4', x: 218.88, y: 122.88, z: 220, ok: false },
  { id: 's3u', group: 'Elegoo', name: 'Saturn 3 Ultra', x: 218.88, y: 122.88, z: 260, ok: false },
  { id: 's3', group: 'Elegoo', name: 'Saturn 3', x: 218.88, y: 122.88, z: 250, ok: false },
  { id: 's2', group: 'Elegoo', name: 'Saturn 2', x: 218.88, y: 123.12, z: 250, ok: false },
  { id: 's1', group: 'Elegoo', name: 'Saturn', x: 192, y: 120, z: 200, ok: true },
  { id: 'm5u', group: 'Elegoo', name: 'Mars 5 Ultra', x: 153.36, y: 77.76, z: 165, ok: true },
  { id: 'm5', group: 'Elegoo', name: 'Mars 5', x: 143.43, y: 89.6, z: 150, ok: true },
  { id: 'm4u', group: 'Elegoo', name: 'Mars 4 Ultra', x: 153.36, y: 77.76, z: 165, ok: false },
  { id: 'm4', group: 'Elegoo', name: 'Mars 4', x: 153.36, y: 77.76, z: 175, ok: false },
  { id: 'm3', group: 'Elegoo', name: 'Mars 3', x: 143, y: 89, z: 175, ok: false },
  { id: 'mono7', group: 'Andere Marken', name: 'Anycubic Photon Mono M7 Pro', x: 223.6, y: 126, z: 230, ok: false },
  { id: 'mono5s', group: 'Andere Marken', name: 'Anycubic Photon Mono M5s', x: 218, y: 123, z: 200, ok: false },
  { id: 'sonic', group: 'Andere Marken', name: 'Phrozen Sonic Mini 8K S', x: 165, y: 72, z: 170, ok: false },
]

export interface MiniRef {
  id: string
  name: string
  /** Höhe vom Tisch bis zur Oberkante, Base eingeschlossen (mm) */
  h: number
  base: string
  /** Breite (mm), bei Figuren der Basendurchmesser */
  w: number
  how: string
  kind: 'figure' | 'walker' | 'vehicle'
  main?: boolean
}

export const MINIS: MiniRef[] = [
  { id: 'guard', name: 'Cadian Guardsman', h: 34, base: '25', w: 25, how: 'grobe Schätzung', kind: 'figure' },
  { id: 'ork', name: 'Ork Boy', h: 40, base: '32', w: 32, how: 'grobe Schätzung', kind: 'figure' },
  {
    id: 'marine',
    name: 'Space Marine',
    h: 43,
    base: '32',
    w: 32,
    how: 'gemessen an echten Kits, 17 Figuren',
    kind: 'figure',
    main: true,
  },
  {
    id: 'plague',
    name: 'Plague Marine',
    h: 41,
    base: '32',
    w: 32,
    how: 'gemessen an echten Kits, 22 Figuren',
    kind: 'figure',
  },
  {
    id: 'rubric',
    name: 'Rubric Marine',
    h: 49,
    base: '32',
    w: 32,
    how: 'gemessen an echten Kits, 14 Figuren',
    kind: 'figure',
  },
  {
    id: 'termie',
    name: 'Terminator',
    h: 54,
    base: '40',
    w: 40,
    how: 'gemessen an echten Kits, 19 Figuren',
    kind: 'figure',
    main: true,
  },
  {
    id: 'custodes',
    name: 'Custodian Guard',
    h: 54,
    base: '40',
    w: 40,
    how: 'gemessen an echten Kits, 7 Figuren',
    kind: 'figure',
  },
  {
    id: 'helbrute',
    name: 'Helbrute',
    h: 61,
    base: '60',
    w: 60,
    how: 'gemessen an echten Kits, 2 Figuren',
    kind: 'walker',
  },
  {
    id: 'dread',
    name: 'Dreadnought',
    h: 77,
    base: '60',
    w: 60,
    how: 'gemessen an echten Kits, 11 Figuren',
    kind: 'walker',
  },
  { id: 'redemptor', name: 'Redemptor Dreadnought', h: 95, base: '90', w: 90, how: 'grobe Schätzung', kind: 'walker' },
  {
    id: 'primarch',
    name: 'Primarch',
    h: 95,
    base: '',
    w: 60,
    how: 'gemessen an echten Kits, 2 Figuren',
    kind: 'figure',
  },
  { id: 'armiger', name: 'Armiger Knight', h: 115, base: '100', w: 100, how: 'grobe Schätzung', kind: 'walker' },
  { id: 'knight', name: 'Imperial Knight', h: 170, base: '170 x 105', w: 170, how: 'grobe Schätzung', kind: 'walker' },
  { id: 'rhino', name: 'Rhino', h: 50, w: 120, base: 'ohne Base', how: 'Messung eines Hobbyisten', kind: 'vehicle' },
  { id: 'raider', name: 'Land Raider', h: 80, w: 165, base: 'ohne Base', how: 'grobe Schätzung', kind: 'vehicle' },
]

/** Teile, die eine ganze Figur darstellen (für Größenvergleich und Armeelisten) */
export const FIGURE_PARTS = ['Full model', 'Torso']

/** Die Referenz, die einem ganzen Modell in der Größe am nächsten ist ("etwa 1,3× ein Terminator") */
export function nearestMini(
  size: { x: number; y: number; z: number } | null,
  scaleFactor = 1,
): { ref: MiniRef; ratio: number; size: number } | null {
  if (!size) return null
  const s = Math.max(size.x, size.y, size.z) * scaleFactor
  if (!s) return null
  const pool = MINIS.filter((r) => r.kind !== 'vehicle')
  const first = pool[0] as MiniRef
  const best = pool.reduce((a, r) => (Math.abs(Math.log(s / r.h)) < Math.abs(Math.log(s / a.h)) ? r : a), first)
  return { ref: best, ratio: s / best.h, size: s }
}
