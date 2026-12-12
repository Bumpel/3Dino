/**
 * Automatische Erkennung aus Dateinamen (Port von pipeline/finalize.py der Desktop-App):
 * Teiletyp, vorgestützt/ungestützt, bereinigter Titel, "do not print", Basengröße.
 * Alles, was ein Mitglied von Hand geändert hat (user_edited), bleibt unangetastet.
 */
export const PART_TYPES = [
  'Full model',
  'Head',
  'Torso',
  'Legs',
  'Arm',
  'Hand',
  'Shoulder pad',
  'Backpack',
  'Weapon',
  'Shield',
  'Banner',
  'Wings',
  'Cloth & cape',
  'Base',
  'Vehicle part',
  'Accessory',
  'Scenery',
] as const

// Erster Treffer gewinnt, deshalb stehen spezielle Teile vor allgemeinen.
const PARTS: [string, RegExp][] = [
  ['Base', /\b(base|bases|basing|plinth|scenic|stand|pedestal|display)\b|\bbase[_\d]|[_\d]base\b|\d+mm\b/],
  ['Head', /head|helm(?!et)?\b|helmet|face|skull|hood|mask|\bcrest/],
  ['Shoulder pad', /shoulder|pauldron|\bpads?\b|\bspad/],
  ['Backpack', /back ?pack|jump ?pack|jetpack|\bpack\b|\bbp\d*\b|bakcpack/],
  ['Hand', /\bhands?\b|_hand|hand_|palm|\bfist|\bclaw/],
  ['Arm', /\barms?\b|arm[_\d]|[_\d]arm\b|\barm\b|forearm|\bl[ _-]?arm|\br[ _-]?arm|elbow/],
  ['Legs', /\blegs?\b|legs?[_\d]|[_\d]legs?\b|\bfeet\b|\bfoot\b|\bthigh|\bknee|\bboots?\b|lower ?body/],
  ['Torso', /torso|chest|\bbody\b|bodies|body[_\d]|[_\d]body\b|upper ?body|\bwaist|\babdomen|\bpelvis/],
  ['Cloth & cape', /\bcape|cloak|tabard|\brobe|loincloth|skirt/],
  ['Wings', /\bwings?\b|wing[_\d]|[_\d]wing\b/],
  ['Shield', /shield|\bbuckler/],
  ['Banner', /banner|\bflag|standard\b|icon bearer/],
  [
    'Weapon',
    /bolter|bolt ?pistol|\bgun|rifle|pistol|cannon|\bsword|\baxe|hammer|\bmace|\bspear|\blance\b|lance_|\bblade|melta|plasma|flamer|lascannon|heavy ?weapon|autocannon|missile|rocket|launcher|glaive|chainsword|chain ?fist|\bstaff\b|\bknife|dagger|halberd|weapon|\bscythe|\bsmg\b|shotgun|\bcombi/,
  ],
  [
    'Vehicle part',
    /\bhull\b|turret|sponson|\btracks?\b|hatch|\bdoor|\bwheels?\b|\bchassis|\bengine|\bcockpit|\bcupola|\bexhaust|\bramp\b|\bfender/,
  ],
  [
    'Accessory',
    /\bbits?\b|pouch|grenade|\bbook|\btome|\bscroll|\bbelt|purity|\bchain|\baccessor|\bcable|\bspike|\bantenna|\bdecor|\bornament|\bvial|\bsatchel|\btrophy/,
  ],
]
// Namensschemata, die Schlüsselwörter schlagen (in der Desktop-App an Renderbildern bestätigt)
const NAME_RULES: [RegExp, string][] = [
  [/^terran_mk/i, 'Head'],
  [/^arm[rl][_ \d]/i, 'Arm'],
]
const UNSUP = /un[ _-]?support|non[ _-]?support|no[ _-]?support|without[ _-]?support|\bnosup|\bunsup|\braw\b/
const SUP =
  /pre[ _-]?support|pre[ _-]?sup\b|presup|\bsupported\b|[ _-]sup(ported)?\b|\bsupports\b|_sup[._ ]|^support[ _-]/
export const NO_PRINT = /do.?n.?t.?print|not.?intended.?for.?print|not.?for.?print|preview.?only|reference.?preview/i
const RANDOM_TAIL = /[-_ ]?(\d{8}|\d{6,})-\d+-[0-9a-z]+$|^[0-9a-f]{13}_/
const ROUND = [25, 28, 32, 40, 50, 60, 65, 80, 90, 100, 130, 160]
const OVAL: [number, number][] = [
  [60, 35],
  [75, 42],
  [90, 52],
  [105, 70],
  [120, 92],
  [150, 95],
  [170, 105],
]
/** Kategorien, in denen ein Kit mit nur einem Mesh ein ganzes Modell ist */
export const FIGURE_CATEGORIES = [
  'Infanterie',
  'Charakter',
  'Elite',
  'Monster',
  'Fahrzeug',
  'Power armour infantry',
  'Terminators',
  'Characters & heroes',
  'Human soldiers',
  'Monsters & daemons',
  'Walkers & mechs',
  'Vehicles & aircraft',
  'Fantasy',
]

/** "night_lords-raptor_v2(1).stl" -> "Night Lords Raptor V2" */
export function cleanTitle(name: string): string {
  let s = (name.split('/').pop() ?? name).replace(/\.[A-Za-z0-9]{2,8}$/, '')
  s = s.replace(RANDOM_TAIL, '').replace(/\s*\(\d+\)$/, '')
  s = s
    .replace(/_+|(?<=[a-z0-9])-(?=[a-z0-9])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (s && s === s.toLowerCase()) s = s.replace(/\b\w/g, (c) => c.toUpperCase())
  return s || name
}

export function detectPart(name: string, dir: string): string | null {
  const base = name.split('/').pop() ?? name
  const rule = NAME_RULES.find(([re]) => re.test(base))
  if (rule) return rule[1]
  const low = `${base.toLowerCase().replace(/[._]/g, ' ')} | ${base.toLowerCase()}`
  const hit = PARTS.find(([, re]) => re.test(low))
  if (hit) return hit[0]
  const lastDir = (dir.split('/').pop() ?? '').toLowerCase()
  return PARTS.find(([, re]) => re.test(lastDir))?.[0] ?? null
}

export function detectSupport(name: string, dir: string): 'presupported' | 'unsupported' | null {
  const both = `${name.toLowerCase()} ${dir.toLowerCase()}`
  if (UNSUP.test(both)) return 'unsupported'
  if (SUP.test(both)) return 'presupported'
  return null
}

/** Basengröße aus den Maßen eines Base-Teils: rund 25–160 mm oder oval */
export function detectBase(size: { x: number; y: number } | null): string | null {
  if (!size) return null
  const [a, b] = [size.x, size.y].sort((p, q) => q - p) as [number, number]
  const round = ROUND.find((x) => Math.abs(a - x) <= 1.5 && Math.abs(b - x) <= 1.5)
  if (round) return `${round} mm`
  const oval = OVAL.find(([x, y]) => Math.abs(a - x) <= 2 && Math.abs(b - y) <= 2)
  return oval ? `${oval[0]} x ${oval[1]} mm` : null
}

export function addTag(tags: string | null, tag: string): string {
  const list = (tags ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
  return list.includes(tag) ? list.join(', ') : [...list, tag].join(', ')
}

export function hasTag(tags: string | null, tag: string): boolean {
  return (tags ?? '')
    .split(',')
    .map((t) => t.trim())
    .includes(tag)
}

/** Ordner und Dateiname aus dem Anzeigenamen ("Kit/heads/kopf.stl") */
export function splitPath(originalName: string): { dir: string; name: string } {
  const parts = originalName.split('/')
  const name = parts.pop() ?? originalName
  return { dir: parts.join('/'), name }
}

/** Datei liegt außerhalb gängiger Größen: wahrscheinlich falsche Einheit (z. B. cm statt mm) */
export function oddScale(size: { x: number; y: number; z: number } | null): boolean {
  if (!size) return false
  const s = Math.max(size.x, size.y, size.z)
  return s > 600 || s < 1
}

/**
 * Welche Dateien eines Kits haben wahrscheinlich die falsche Größe (Tag "check size")?
 * - offensichtlich falsch: unter 1 mm oder über 600 mm
 * - eine Base mit Größe im Namen ("base_32mm") ist deutlich anders groß: dann ist das ganze Kit verschoben
 * - ein Teil ist 5× größer oder kleiner als die anderen Teile gleichen Typs im Kit
 */
export function sizeSuspects(
  items: { id: number; name: string; part: string | null; size: { x: number; y: number; z: number } | null }[],
): Set<number> {
  const out = new Set<number>()
  const big = (s: { x: number; y: number; z: number }) => Math.max(s.x, s.y, s.z)
  for (const it of items) if (oddScale(it.size)) out.add(it.id)
  for (const it of items) {
    if (it.part !== 'Base' || !it.size) continue
    const m = /(\d{2,3}) ?mm/.exec(it.name.toLowerCase())
    if (!m) continue
    const ratio = Number(m[1]) / big(it.size)
    if (ratio > 1.5 || ratio < 0.67) for (const x of items) if (x.size) out.add(x.id)
  }
  const byPart = new Map<string, { id: number; s: number }[]>()
  for (const it of items) {
    if (!it.size || !it.part) continue
    byPart.set(it.part, [...(byPart.get(it.part) ?? []), { id: it.id, s: big(it.size) }])
  }
  for (const group of byPart.values()) {
    if (group.length < 3) continue
    const sorted = group.map((g) => g.s).sort((a, b) => a - b)
    const med = sorted[Math.floor(sorted.length / 2)] ?? 0
    for (const g of group) if (med > 0 && (g.s / med > 5 || g.s / med < 0.2)) out.add(g.id)
  }
  return out
}

// ── Gleiche Modelle in verschiedenen Fassungen (vorgestützt, repariert, hohl …) ──────────────

const NOISE =
  /(pre)?[ _-]?(un)?[ _-]?(supported|support|sup|repaired|fixed|fix|hollow(ed)?|lod\d*|printed|user[ _-]?friendly)\b|\(\d+\)|[ _-]v\d+(\.\d+)?$/gi

export function versionStem(name: string): string {
  const s = (name.split('/').pop() ?? name).replace(/\.[A-Za-z0-9]{2,8}$/, '')
  return s
    .replace(NOISE, '')
    .replace(/[ _-]+/g, ' ')
    .trim()
    .toLowerCase()
}

// ── Links/rechts für die Kit-Lückenprüfung ──────────────────────────────────────────────────

export const KIT_SIDE = /(?<![a-z0-9])(left|right)(?![a-z])|(?<![a-z0-9])(l|r)$/
export const SIDE = /(?<![a-z0-9])(l|r|left|right)(?![a-z])/
