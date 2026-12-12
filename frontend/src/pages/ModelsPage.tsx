import type { ModelListQuery, ModelSummary, PartListQuery } from '@3dino/shared'
import { MODEL_SORTS, PART_SORTS } from '@3dino/shared'
import {
  AspectRatio,
  Badge,
  Box,
  Button,
  Card,
  Center,
  Drawer,
  Grid,
  Group,
  Image,
  Loader,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useDebouncedValue, useDisclosure, useIntersection } from '@mantine/hooks'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { useModelFacets, useModels } from '../api/queries.ts'
import { partIds, useParts, usePrintListMutations } from '../api/werkstatt.ts'
import { AddToListButton } from '../components/catalog/AddToListButton.tsx'
import { FILTER_KEYS, type FilterKey, FilterPanel } from '../components/catalog/FilterPanel.tsx'
import { PartCard } from '../components/catalog/PartCard.tsx'
import { showError, showSuccess } from '../lib/notify.ts'

const PAGE = 48
const KIT_SORT_LABELS: Record<(typeof MODEL_SORTS)[number], string> = {
  new: 'Neueste zuerst',
  old: 'Älteste zuerst',
  name: 'Name',
  updated: 'Zuletzt geändert',
  parts: 'Meiste Teile',
  size: 'Größte Dateien',
}
const PART_SORT_LABELS: Record<(typeof PART_SORTS)[number], string> = {
  name: 'Name',
  size: 'Größte zuerst',
  new: 'Neueste zuerst',
  tris: 'Meiste Dreiecke',
  volume: 'Meistes Harz',
}

function KitCard({ model }: { model: ModelSummary }) {
  const parts = model.meshCount + model.slicerCount
  return (
    <Card component={Link} to={`/models/${model.id}`} withBorder padding={0} style={{ textDecoration: 'none' }}>
      <AspectRatio ratio={1}>
        {model.previewUrl ? (
          <Image src={model.previewUrl} alt="" fit="contain" loading="lazy" bg="#0a0c0f" />
        ) : (
          <Center bg="#0a0c0f">
            <Text size="sm" c="dimmed">
              {model.pendingCount ? 'Wird ausgewertet …' : 'Noch kein Vorschaubild'}
            </Text>
          </Center>
        )}
      </AspectRatio>
      <Group pos="absolute" top={8} right={8} gap={4}>
        {parts > 1 && (
          <Badge variant="filled" color="dark">
            {parts} Teile
          </Badge>
        )}
        {model.favouriteCount > 0 && (
          <Badge variant="filled" color="yellow">
            ★
          </Badge>
        )}
      </Group>
      {parts > 0 && model.printedCount > 0 && (
        <Progress value={(model.printedCount / parts) * 100} size="xs" color="teal" radius={0} aria-label="gedruckt" />
      )}
      <Stack gap={2} p="sm">
        <Text fw={600} truncate>
          {model.title}
        </Text>
        <Text size="sm" c="dimmed" truncate>
          {[model.faction, model.category, model.unit].filter(Boolean).join(' · ') || model.folder}
        </Text>
      </Stack>
    </Card>
  )
}

export function ModelsPage() {
  // Filter stehen in der Adresse (/models?view=parts&part=Head), damit man Links teilen kann und "Zurück" funktioniert
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('q') ?? '')
  const [debounced] = useDebouncedValue(search, 350)
  const [filtersOpen, filters] = useDisclosure(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const facets = useModelFacets()
  const navigate = useNavigate()
  const view = params.get('view') === 'parts' ? 'parts' : 'kits'
  const printList = usePrintListMutations()

  const setParam = (key: string, value: string | null | undefined) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: key === 'q' })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: nur auf die verzögerte Eingabe reagieren
  useEffect(() => {
    if ((params.get('q') ?? '') !== debounced) setParam('q', debounced || null)
  }, [debounced])

  const filterValues = Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? undefined])) as Partial<
    Record<FilterKey, string>
  >
  const common = {
    q: params.get('q') ?? undefined,
    owner: params.get('owner') ? Number(params.get('owner')) : undefined,
    ...filterValues,
  }
  const kitQuery = {
    ...common,
    sort: (params.get('sort') as ModelListQuery['sort']) ?? 'new',
    limit: PAGE,
  } as Omit<ModelListQuery, 'offset'>
  const partQuery = {
    ...common,
    sort: (params.get('sort') as PartListQuery['sort']) ?? 'name',
    copies: params.get('copies') === '1' ? '1' : undefined,
    printable: params.get('printable') === '1' ? '1' : undefined,
    kind: (params.get('kind') as PartListQuery['kind']) ?? undefined,
    limit: 96,
  } as Omit<PartListQuery, 'offset'>

  const kits = useModels(view === 'kits' ? kitQuery : { ...kitQuery, limit: 1 })
  const parts = useParts(view === 'parts' ? partQuery : { ...partQuery, limit: 1 })
  const active = view === 'kits' ? kits : parts
  const total = active.data?.pages[0]?.total ?? 0

  // automatisch nachladen, wenn das Ende der Liste sichtbar wird
  const { ref: endRef, entry } = useIntersection({ rootMargin: '600px' })
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur beim Sichtbarwerden
  useEffect(() => {
    if (entry?.isIntersecting && active.hasNextPage && !active.isFetchingNextPage) void active.fetchNextPage()
  }, [entry?.isIntersecting, active.hasNextPage])

  const addAll = async () => {
    try {
      const ids = await partIds({ ...partQuery, limit: undefined, sort: undefined })
      const r = await printList.add.mutateAsync(ids)
      showSuccess(`${r.added} Teile zur Druckliste hinzugefügt (Strg+Z macht es rückgängig)`)
    } catch (e) {
      showError(e)
    }
  }

  const panel = <FilterPanel facets={facets.data} value={filterValues} onChange={(k, v) => setParam(k, v)} />

  return (
    <Grid gutter="lg">
      <Grid.Col span={{ base: 12, md: 3 }} visibleFrom="md">
        {panel}
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 9 }}>
        <Stack>
          <Group justify="space-between" align="end">
            <div>
              <Title order={2}>Stöbern</Title>
              <Text c="dimmed">
                {total} {view === 'kits' ? (total === 1 ? 'Kit' : 'Kits') : total === 1 ? 'Teil' : 'Teile'}
                {facets.data ? ` · ${facets.data.totals.kits} Kits, ${facets.data.totals.parts} Teile insgesamt` : ''}
                {facets.data?.totals.pending ? ` · ${facets.data.totals.pending} werden noch ausgewertet` : ''}
              </Text>
            </div>
            <Group>
              <Button variant="default" hiddenFrom="md" onClick={filters.open}>
                Filter
              </Button>
              <Button component={Link} to="/models/new">
                + Hochladen
              </Button>
            </Group>
          </Group>
          <Group grow preventGrowOverflow={false} wrap="wrap">
            <SegmentedControl
              aria-label="Ansicht"
              data={[
                { value: 'kits', label: 'Kits' },
                { value: 'parts', label: 'Teile' },
              ]}
              value={view}
              onChange={(v) => {
                const next = new URLSearchParams(params)
                if (v === 'parts') next.set('view', 'parts')
                else next.delete('view')
                next.delete('sort')
                setParams(next)
                setSelected(new Set())
              }}
              style={{ flexGrow: 0 }}
            />
            <TextInput
              placeholder="Suchen: Name, Fraktion, Teil, Ordner, Dateiname …"
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              aria-label="Suchen"
              miw={220}
            />
            <Select
              placeholder="Von allen"
              clearable
              aria-label="Hochgeladen von"
              data={(facets.data?.owners ?? []).map((o) => ({
                value: String(o.id),
                label: `${o.displayName} (${o.count})`,
              }))}
              value={params.get('owner')}
              onChange={(v) => setParam('owner', v)}
              maw={200}
            />
            <Select
              aria-label="Sortierung"
              data={
                view === 'kits'
                  ? MODEL_SORTS.map((s) => ({ value: s, label: KIT_SORT_LABELS[s] }))
                  : PART_SORTS.map((s) => ({ value: s, label: PART_SORT_LABELS[s] }))
              }
              value={params.get('sort') ?? (view === 'kits' ? 'new' : 'name')}
              onChange={(v) => setParam('sort', v)}
              allowDeselect={false}
              maw={200}
            />
          </Group>
          {view === 'parts' && (
            <Group>
              <Switch
                label="Exakte Kopien zeigen"
                checked={params.get('copies') === '1'}
                onChange={(e) => setParam('copies', e.currentTarget.checked ? '1' : null)}
              />
              <Switch
                label="Nur druckbare"
                checked={params.get('printable') === '1'}
                onChange={(e) => setParam('printable', e.currentTarget.checked ? '1' : null)}
              />
              <Select
                aria-label="Dateiart"
                placeholder="Alle Arten"
                clearable
                size="xs"
                data={[
                  { value: 'mesh', label: '3D-Modelle' },
                  { value: 'slicer', label: 'Slicer-Dateien' },
                  { value: 'other', label: 'Andere (z. B. Blender)' },
                  { value: 'image', label: 'Bilder' },
                ]}
                value={params.get('kind')}
                onChange={(v) => setParam('kind', v)}
              />
              <Button size="xs" variant="light" onClick={addAll} disabled={!total}>
                Alle {total} zur Druckliste
              </Button>
              {selected.size > 0 && (
                <>
                  <Button size="xs" onClick={() => printList.add.mutate([...selected], { onError: showError })}>
                    {selected.size} zur Druckliste
                  </Button>
                  <AddToListButton fileIds={[...selected]} size="xs" />
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => navigate(`/compare?ids=${[...selected].join(',')}`)}
                  >
                    Größen vergleichen
                  </Button>
                  <Button size="xs" variant="subtle" onClick={() => setSelected(new Set())}>
                    Auswahl aufheben
                  </Button>
                </>
              )}
            </Group>
          )}
          {active.isLoading ? (
            <Center py="xl">
              <Loader />
            </Center>
          ) : total === 0 ? (
            <Center py="xl">
              <Text c="dimmed">
                {facets.data?.totals.kits
                  ? 'Nichts gefunden. Andere Suchbegriffe oder Filter probieren.'
                  : 'Noch keine Modelle. Lade das erste hoch!'}
              </Text>
            </Center>
          ) : view === 'kits' ? (
            <SimpleGrid cols={{ base: 2, sm: 3, lg: 4, xl: 5 }}>
              {kits.data?.pages
                .flatMap((p) => p.items)
                .map((m) => (
                  <KitCard key={m.id} model={m} />
                ))}
            </SimpleGrid>
          ) : (
            <SimpleGrid cols={{ base: 2, sm: 3, lg: 4, xl: 6 }}>
              {parts.data?.pages
                .flatMap((p) => p.items)
                .map((p) => (
                  <PartCard
                    key={p.id}
                    part={p}
                    selected={selected.has(p.id)}
                    onSelect={(on) =>
                      setSelected((s) => {
                        const n = new Set(s)
                        if (on) n.add(p.id)
                        else n.delete(p.id)
                        return n
                      })
                    }
                  />
                ))}
            </SimpleGrid>
          )}
          <Box ref={endRef} h={1} />
          {active.isFetchingNextPage && (
            <Center>
              <Loader size="sm" />
            </Center>
          )}
        </Stack>
      </Grid.Col>
      <Drawer opened={filtersOpen} onClose={filters.close} title="Filter" size="sm">
        {panel}
      </Drawer>
    </Grid>
  )
}
