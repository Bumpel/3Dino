import type { PartSummary, Suggestion } from '@3dino/shared'
import { PART_LABELS, PART_TYPES } from '@3dino/shared'
import {
  AspectRatio,
  Button,
  Card,
  Center,
  Group,
  Image,
  Loader,
  Modal,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { fetchParts, fetchSuggestions } from '../../api/werkstatt.ts'

function Tile({ p, sub, onPick }: { p: PartSummary; sub?: string; onPick: () => void }) {
  return (
    <Card
      withBorder
      padding={0}
      style={{ cursor: 'pointer' }}
      onClick={onPick}
      role="button"
      aria-label={`${p.title} wählen`}
    >
      <AspectRatio ratio={1}>
        {p.thumbUrl ? (
          <Image src={p.thumbUrl} alt="" fit="contain" bg="#0a0c0f" loading="lazy" />
        ) : (
          <Center bg="#0a0c0f">–</Center>
        )}
      </AspectRatio>
      <Stack gap={0} p={6}>
        <Text size="xs" fw={600} lineClamp={2}>
          {p.title}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {sub ?? `${p.size ? `${Math.round(Math.max(p.size.x, p.size.y, p.size.z))} mm · ` : ''}${p.modelTitle}`}
        </Text>
      </Stack>
    </Card>
  )
}

/**
 * Teil auswählen: Suche über alle druckbaren Teile, vorgefiltert auf den Teiletyp des Slots,
 * dazu Vorschläge passend zum Bau (Gegenstück, gleiches Kit, ähnliche Pose).
 */
export function PartPicker({
  opened,
  title,
  kind,
  suggest,
  onPick,
  onClose,
}: {
  opened: boolean
  title: string
  kind: string
  suggest?: { part: string; other?: number; body?: number; legs?: number } | null
  onPick: (p: PartSummary) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const [part, setPart] = useState<string | null>(kind || null)
  const [debounced] = useDebouncedValue(q, 250)
  const list = useInfiniteQuery({
    queryKey: ['picker', debounced, part],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchParts({
        q: debounced || undefined,
        part: part ?? undefined,
        kind: 'mesh',
        printable: '1',
        limit: 60,
        offset: pageParam,
      }),
    getNextPageParam: (last, pages) => {
      const n = pages.reduce((s, p) => s + p.items.length, 0)
      return n < last.total ? n : undefined
    },
    enabled: opened,
  })
  const sug = useQuery({
    queryKey: ['suggest', suggest],
    queryFn: () => fetchSuggestions(suggest as NonNullable<typeof suggest>),
    enabled: opened && Boolean(suggest),
  })
  const pick = (p: PartSummary) => {
    onPick(p)
    onClose()
  }
  return (
    <Modal opened={opened} onClose={onClose} title={title} size="80rem" data-kitbash-picker>
      <Stack data-kitbash-picker>
        <Group grow>
          <TextInput
            placeholder="Suchen, z. B. night lords"
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            data-autofocus
            aria-label="Suchen"
          />
          <Select
            aria-label="Teiletyp"
            placeholder="Alle Teiletypen"
            clearable
            data={PART_TYPES.map((t) => ({ value: t, label: PART_LABELS[t] ?? t }))}
            value={part}
            onChange={setPart}
          />
        </Group>
        {(sug.data?.length ?? 0) > 0 && (
          <>
            <Title order={5}>Vorschläge für diesen Bau</Title>
            <SimpleGrid cols={{ base: 3, sm: 5, md: 6, lg: 8 }} spacing="xs">
              {sug.data?.slice(0, 16).map((p: Suggestion) => (
                <Tile key={p.id} p={p} sub={p.why} onPick={() => pick(p)} />
              ))}
            </SimpleGrid>
            <Title order={5}>Alles</Title>
          </>
        )}
        {list.isLoading ? (
          <Center py="md">
            <Loader />
          </Center>
        ) : (
          <SimpleGrid cols={{ base: 3, sm: 5, md: 6, lg: 8 }} spacing="xs">
            {list.data?.pages
              .flatMap((pg) => pg.items)
              .map((p) => (
                <Tile key={p.id} p={p} onPick={() => pick(p)} />
              ))}
          </SimpleGrid>
        )}
        {list.hasNextPage && (
          <Button variant="default" onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
            Mehr zeigen
          </Button>
        )}
      </Stack>
    </Modal>
  )
}
