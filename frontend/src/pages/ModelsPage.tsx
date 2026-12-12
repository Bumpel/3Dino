import type { ModelListQuery, ModelSummary } from '@3dino/shared'
import { MODEL_SORTS } from '@3dino/shared'
import {
  AspectRatio,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Image,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useModelFacets, useModels } from '../api/queries.ts'

const PAGE = 48
const SORT_LABELS: Record<(typeof MODEL_SORTS)[number], string> = {
  new: 'Neueste zuerst',
  old: 'Älteste zuerst',
  name: 'Name',
  updated: 'Zuletzt geändert',
}

function ModelCard({ model }: { model: ModelSummary }) {
  return (
    <Card component={Link} to={`/models/${model.id}`} withBorder padding={0} style={{ textDecoration: 'none' }}>
      <AspectRatio ratio={4 / 3}>
        {model.previewUrl ? (
          <Image src={model.previewUrl} alt="" fit="cover" loading="lazy" bg="#0a0c0f" />
        ) : (
          <Center bg="#0a0c0f">
            <Text size="sm" c="dimmed">
              Noch kein Vorschaubild
            </Text>
          </Center>
        )}
      </AspectRatio>
      {model.meshCount > 1 && (
        <Badge pos="absolute" top={8} right={8} variant="filled" color="dark">
          {model.meshCount} Teile
        </Badge>
      )}
      <Stack gap={2} p="sm">
        <Text fw={600} truncate>
          {model.title}
        </Text>
        <Text size="sm" c="dimmed" truncate>
          {[model.faction, model.category, model.owner.displayName].filter(Boolean).join(' · ')}
        </Text>
      </Stack>
    </Card>
  )
}

export function ModelsPage() {
  // Filter stehen in der Adresse (/models?faction=Orks), damit man Links teilen kann und "Zurück" funktioniert
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('q') ?? '')
  const [debounced] = useDebouncedValue(search, 350)
  const facets = useModelFacets()

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: key === 'q' })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: nur auf die verzögerte Eingabe reagieren
  useEffect(() => {
    if ((params.get('q') ?? '') !== debounced) setParam('q', debounced || null)
  }, [debounced])

  const query: Omit<ModelListQuery, 'offset'> = {
    q: params.get('q') ?? undefined,
    faction: params.get('faction') ?? undefined,
    category: params.get('category') ?? undefined,
    owner: params.get('owner') ? Number(params.get('owner')) : undefined,
    sort: (params.get('sort') as ModelListQuery['sort']) ?? 'new',
    limit: PAGE,
  }
  const models = useModels(query)
  const items = models.data?.pages.flatMap((p) => p.items) ?? []
  const total = models.data?.pages[0]?.total ?? 0
  const filtered = Boolean(query.q || query.faction || query.category || query.owner)

  return (
    <Stack>
      <Group justify="space-between" align="end">
        <div>
          <Title order={2}>Modelle</Title>
          <Text c="dimmed">
            {total} {total === 1 ? 'Modell' : 'Modelle'}
            {filtered && facets.data ? ` von ${facets.data.total}` : ''}
          </Text>
        </div>
        <Button component={Link} to="/models/new">
          + Modell hochladen
        </Button>
      </Group>
      <Group grow preventGrowOverflow={false} wrap="wrap">
        <TextInput
          placeholder="Suchen: Name, Fraktion, Tag, Dateiname …"
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          aria-label="Suchen"
          miw={220}
        />
        <Select
          placeholder="Alle Fraktionen"
          clearable
          searchable
          aria-label="Fraktion"
          data={(facets.data?.factions ?? []).map((f) => ({ value: f.value, label: `${f.value} (${f.count})` }))}
          value={query.faction ?? null}
          onChange={(v) => setParam('faction', v)}
        />
        <Select
          placeholder="Alle Kategorien"
          clearable
          aria-label="Kategorie"
          data={(facets.data?.categories ?? []).map((f) => ({ value: f.value, label: `${f.value} (${f.count})` }))}
          value={query.category ?? null}
          onChange={(v) => setParam('category', v)}
        />
        <Select
          placeholder="Von allen"
          clearable
          aria-label="Hochgeladen von"
          data={(facets.data?.owners ?? []).map((o) => ({
            value: String(o.id),
            label: `${o.displayName} (${o.count})`,
          }))}
          value={query.owner ? String(query.owner) : null}
          onChange={(v) => setParam('owner', v)}
        />
        <Select
          aria-label="Sortierung"
          data={MODEL_SORTS.map((s) => ({ value: s, label: SORT_LABELS[s] }))}
          value={query.sort ?? 'new'}
          onChange={(v) => setParam('sort', v === 'new' ? null : v)}
          allowDeselect={false}
        />
      </Group>
      {models.data && items.length === 0 ? (
        <Center py="xl">
          <Text c="dimmed">
            {facets.data?.total
              ? 'Nichts gefunden. Andere Suchbegriffe oder Filter probieren.'
              : 'Noch keine Modelle. Lade das erste hoch!'}
          </Text>
        </Center>
      ) : (
        <SimpleGrid cols={{ base: 2, sm: 3, md: 4, xl: 6 }}>
          {items.map((m) => (
            <ModelCard key={m.id} model={m} />
          ))}
        </SimpleGrid>
      )}
      {models.hasNextPage && (
        <Center>
          <Button variant="default" loading={models.isFetchingNextPage} onClick={() => models.fetchNextPage()}>
            Mehr laden
          </Button>
        </Center>
      )}
    </Stack>
  )
}
