import type { ModelFacets } from '@3dino/shared'

export const MODEL_CATEGORIES = [
  'Infanterie',
  'Charakter',
  'Fahrzeug',
  'Monster',
  'Elite',
  'Bits & Umbauteile',
  'Gelände',
  'Base',
  'Sonstiges',
]
export const SCALES = ['28 mm', '32 mm', '54 mm', '75 mm', 'Heroic 28 mm']
export const FACTIONS = [
  'Adepta Sororitas',
  'Adeptus Custodes',
  'Aeldari',
  'Astra Militarum',
  'Blood Angels',
  'Chaos Space Marines',
  'Dark Angels',
  'Death Guard',
  'Grey Knights',
  'Imperial Fists',
  'Iron Hands',
  'Necrons',
  'Night Lords',
  'Orks',
  'Space Marines',
  'Space Wolves',
  "T'au Empire",
  'Thousand Sons',
  'Tyraniden',
  'World Eaters',
]

/** Vorschläge für Eingabefelder: was es schon gibt, plus feste Liste, ohne Doppelte */
export function suggestions(
  kind: 'faction' | 'category',
  facets: ModelFacets | undefined,
  extra: string[] = FACTIONS,
): string[] {
  const known = (kind === 'faction' ? facets?.factions : facets?.categories)?.map((f) => f.value) ?? []
  return [...new Set([...known, ...(kind === 'faction' ? FACTIONS : extra)])]
}
