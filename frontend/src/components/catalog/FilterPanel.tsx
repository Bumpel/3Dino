import type { ModelFacets } from '@3dino/shared'
import { CHECKED_LABELS, MINE_LABELS, PART_LABELS, SUPPORT_LABELS } from '@3dino/shared'
import { Accordion, Badge, Button, Group, ScrollArea, Stack, Text, UnstyledButton } from '@mantine/core'

type Facet = { value: string; count: number }

export const FILTER_KEYS = [
  'mine',
  'category',
  'faction',
  'scale',
  'part',
  'support',
  'base',
  'checked',
  'folder',
  'utype',
  'era',
  'armour',
] as const
export type FilterKey = (typeof FILTER_KEYS)[number]

const TITLES: Record<FilterKey, string> = {
  mine: 'Meine',
  category: 'Kategorie',
  faction: 'Fraktion',
  scale: 'Maßstab',
  part: 'Teil',
  support: 'Supports',
  base: 'Base',
  checked: 'Geprüft',
  folder: 'Ordner',
  utype: 'Einheitentyp',
  era: 'Ära',
  armour: 'Rüstung',
}

const label = (key: FilterKey, value: string) => {
  if (value === '(none)') return 'ohne Angabe'
  if (key === 'part') return PART_LABELS[value] ?? value
  if (key === 'support') return SUPPORT_LABELS[value] ?? value
  if (key === 'mine') return MINE_LABELS[value] ?? value
  if (key === 'checked') return CHECKED_LABELS[value] ?? value
  return value
}

function facetsFor(key: FilterKey, f: ModelFacets): Facet[] {
  const map: Record<FilterKey, Facet[]> = {
    mine: f.mine,
    category: f.categories,
    faction: f.factions,
    scale: f.scales,
    part: f.parts,
    support: f.supports,
    base: f.bases,
    checked: f.checked,
    folder: f.folders,
    utype: f.utypes,
    era: f.eras,
    armour: f.armours,
  }
  return map[key]
}

/** Filterleiste wie in der Desktop-App: je Eigenschaft die Werte mit Anzahl, ein Klick filtert */
export function FilterPanel({
  facets,
  value,
  onChange,
}: {
  facets: ModelFacets | undefined
  value: Partial<Record<FilterKey, string>>
  onChange: (key: FilterKey, v: string | undefined) => void
}) {
  if (!facets) return null
  const active = FILTER_KEYS.filter((k) => value[k])
  return (
    <Stack gap="xs">
      {active.length > 0 && (
        <Group gap={4}>
          {active.map((k) => (
            <Badge
              key={k}
              rightSection="×"
              style={{ cursor: 'pointer' }}
              onClick={() => onChange(k, undefined)}
              tt="none"
            >
              {TITLES[k]}: {label(k, value[k] as string)}
            </Badge>
          ))}
          <Button
            size="compact-xs"
            variant="subtle"
            onClick={() => {
              for (const k of active) onChange(k, undefined)
            }}
          >
            alle weg
          </Button>
        </Group>
      )}
      <Accordion
        multiple
        defaultValue={['mine', 'category', 'faction', 'part']}
        variant="separated"
        chevronPosition="left"
      >
        {FILTER_KEYS.map((key) => {
          const items = facetsFor(key, facets).filter((x) => x.count > 0 || key === 'mine')
          if (!items.length) return null
          return (
            <Accordion.Item key={key} value={key}>
              <Accordion.Control>
                <Text size="sm" fw={600}>
                  {TITLES[key]}
                </Text>
              </Accordion.Control>
              <Accordion.Panel>
                <ScrollArea.Autosize mah={260}>
                  <Stack gap={2}>
                    {items.map((x) => {
                      const on = value[key] === x.value
                      return (
                        <UnstyledButton
                          key={x.value}
                          onClick={() => onChange(key, on ? undefined : x.value)}
                          px={6}
                          py={2}
                          style={{ borderRadius: 4, background: on ? 'var(--mantine-color-gold-9)' : undefined }}
                          aria-pressed={on}
                        >
                          <Group justify="space-between" wrap="nowrap" gap="xs">
                            <Text size="sm" truncate>
                              {label(key, x.value)}
                            </Text>
                            {key !== 'mine' || x.count > 0 ? (
                              <Text size="xs" c="dimmed">
                                {x.count}
                              </Text>
                            ) : null}
                          </Group>
                        </UnstyledButton>
                      )
                    })}
                  </Stack>
                </ScrollArea.Autosize>
              </Accordion.Panel>
            </Accordion.Item>
          )
        })}
      </Accordion>
    </Stack>
  )
}
