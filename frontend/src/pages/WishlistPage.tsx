import type { WishCategory, WishItem } from '@3dino/shared'
import { STOCK_LABELS, WISH_CATEGORIES, WISH_CATEGORY_LABELS } from '@3dino/shared'
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { useMe, usePriceStatus, useWishlist, useWishMutations } from '../api/queries.ts'
import { PriceHistoryModal } from '../components/PriceHistoryModal.tsx'
import { WishImportModal } from '../components/WishImportModal.tsx'
import { WishItemModal } from '../components/WishItemModal.tsx'
import { formatDate, formatMoney, formatRelative } from '../lib/format.ts'
import { showError, showSuccess } from '../lib/notify.ts'

const STOCK_COLOR = { in: 'teal', out: 'red', late: 'orange', unknown: 'gray' } as const
const SORTS = [
  { value: 'category', label: 'Nach Kategorie' },
  { value: 'added', label: 'Neueste zuerst' },
  { value: 'price', label: 'Preis absteigend' },
  { value: 'price_asc', label: 'Preis aufsteigend' },
  { value: 'name', label: 'Name' },
  { value: 'shop', label: 'Shop' },
  { value: 'change', label: 'Letzte Preisänderung' },
]
const byName = (a: WishItem, b: WishItem) => a.name.localeCompare(b.name, 'de')
const SORTERS: Record<string, (a: WishItem, b: WishItem) => number> = {
  category: (a, b) => WISH_CATEGORIES.indexOf(a.category) - WISH_CATEGORIES.indexOf(b.category) || byName(a, b),
  added: (a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? '') || b.id - a.id,
  price: (a, b) => (b.priceEur ?? -1) - (a.priceEur ?? -1),
  price_asc: (a, b) => (a.priceEur ?? 1e9) - (b.priceEur ?? 1e9),
  name: byName,
  shop: (a, b) => (a.shop ?? '').localeCompare(b.shop ?? '', 'de') || byName(a, b),
  change: (a, b) => (b.priceChangedAt ?? '').localeCompare(a.priceChangedAt ?? ''),
}

function PriceCell({ item }: { item: WishItem }) {
  if (item.category === 'links') return null
  const changed = item.previousPrice !== null && item.price !== null && item.previousPrice !== item.price
  const cheaper = changed && (item.price as number) < (item.previousPrice as number)
  return (
    <Stack gap={0} align="flex-end">
      <Group gap={6}>
        {item.comparePrice !== null && (
          <Text size="sm" c="dimmed" td="line-through">
            {formatMoney(item.comparePrice, item.currency)}
          </Text>
        )}
        <Text fw={700} size="lg">
          {item.price === null ? (
            <Text span c="dimmed">
              Preis unbekannt
            </Text>
          ) : (
            formatMoney(item.price, item.currency)
          )}
        </Text>
      </Group>
      {item.currency !== 'EUR' && item.priceEur !== null && (
        <Text size="xs" c="dimmed">
          ≈ {formatMoney(item.priceEur)}
        </Text>
      )}
      {changed && (
        <Text size="xs" c={cheaper ? 'teal' : 'red'} title={`vorher ${formatMoney(item.previousPrice, item.currency)}`}>
          {cheaper ? '▼' : '▲'}{' '}
          {formatMoney(Math.abs((item.price as number) - (item.previousPrice as number)), item.currency)}{' '}
          {cheaper ? 'günstiger' : 'teurer'} seit {formatDate(item.priceChangedAt)}
        </Text>
      )}
    </Stack>
  )
}

function ItemRow(props: {
  item: WishItem
  mine: boolean
  onEdit: () => void
  onHistory: () => void
  checking: boolean
  onCheck: () => void
  onToggle: (bought: boolean) => void
  onDelete: () => void
}) {
  const { item, mine } = props
  const status =
    item.checkStatus === 'error' ? (
      <Tooltip label={item.checkMessage}>
        <Badge color="red" variant="light">
          Prüfung fehlgeschlagen
        </Badge>
      </Tooltip>
    ) : item.checkStatus === 'skipped' || (!item.autoCheck && item.category !== 'links' && item.url) ? (
      <Text size="xs" c="dimmed" title={item.checkMessage ?? undefined}>
        nicht automatisch prüfbar
      </Text>
    ) : item.checkedAt ? (
      <Text size="xs" c="dimmed">
        geprüft {formatRelative(item.checkedAt)}
      </Text>
    ) : null
  return (
    <Card withBorder padding="sm" opacity={item.bought ? 0.55 : 1}>
      <Group align="flex-start" wrap="nowrap" gap="sm">
        {mine ? (
          <Checkbox
            mt={4}
            checked={item.bought}
            onChange={(e) => props.onToggle(e.currentTarget.checked)}
            aria-label="Gekauft"
            title="Gekauft"
          />
        ) : item.bought ? (
          <Text mt={2}>✓</Text>
        ) : null}
        <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
          {item.url ? (
            <Anchor href={item.url} target="_blank" rel="noopener noreferrer" fw={600} c="inherit">
              {item.name}
            </Anchor>
          ) : (
            <Text fw={600}>{item.name}</Text>
          )}
          <Group gap={6}>
            {item.shop && (
              <Text size="sm" c="dimmed">
                {item.shop}
              </Text>
            )}
            {item.faction && (
              <Badge variant="outline" color="gray">
                {item.faction}
              </Badge>
            )}
            {item.category !== 'links' && (
              <Badge variant="light" color={STOCK_COLOR[item.stock]}>
                {item.availability || STOCK_LABELS[item.stock]}
              </Badge>
            )}
          </Group>
          {item.description && (
            <Text size="sm" c="dimmed">
              {item.description}
            </Text>
          )}
          {item.note && (
            <Text size="sm" c="dimmed">
              Notiz: {item.note}
            </Text>
          )}
        </Stack>
        <Stack gap={6} align="flex-end" miw={170}>
          <PriceCell item={item} />
          <Group gap={4} justify="flex-end">
            {mine && (
              <Button size="compact-xs" variant="default" onClick={props.onEdit}>
                Bearbeiten
              </Button>
            )}
            {mine && item.autoCheck && !item.bought && (
              <Button size="compact-xs" variant="default" onClick={props.onCheck} loading={props.checking}>
                Prüfen
              </Button>
            )}
            <Button size="compact-xs" variant="subtle" onClick={props.onHistory}>
              Verlauf
            </Button>
            {mine && (
              <ActionIcon size="sm" variant="subtle" color="red" onClick={props.onDelete} aria-label="Löschen">
                ✕
              </ActionIcon>
            )}
          </Group>
          {status}
        </Stack>
      </Group>
    </Card>
  )
}

export function WishlistPage() {
  const who = useParams().userId ?? 'me'
  const me = useMe().data
  const list = useWishlist(who === String(me?.id) ? 'me' : who)
  const status = usePriceStatus()
  const { update, remove, check, checkAll, refresh } = useWishMutations()
  const [editing, setEditing] = useState<WishItem | null | 'new'>(null)
  const [history, setHistory] = useState<WishItem | null>(null)
  const [importing, setImporting] = useState(false)
  const [checkingId, setCheckingId] = useState<number | null>(null)
  const [filters, setFilters] = useState({
    q: '',
    category: '',
    faction: '',
    shop: '',
    state: 'open',
    changes: false,
    sort: 'category',
  })
  const set = (patch: Partial<typeof filters>) => setFilters((f) => ({ ...f, ...patch }))

  // Läuft gerade eine Preisprüfung und endet sie, die Liste neu laden
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && status.data && !status.data.running) {
      refresh()
      showSuccess('Preisprüfung fertig')
    }
    wasRunning.current = Boolean(status.data?.running)
  }, [status.data, refresh])

  const data = list.data
  const items = data?.items ?? []
  const values = (key: 'faction' | 'shop') =>
    [...new Set(items.map((i) => i[key]).filter((v): v is string => Boolean(v)))].sort((a, b) =>
      a.localeCompare(b, 'de'),
    )
  const visible = useMemo(() => {
    const q = filters.q.trim().toLowerCase()
    return items
      .filter(
        (i) =>
          (filters.state === 'all' || (filters.state === 'bought') === i.bought) &&
          (!filters.category || i.category === filters.category) &&
          (!filters.faction || i.faction === filters.faction) &&
          (!filters.shop || i.shop === filters.shop) &&
          (!filters.changes || (i.previousPrice !== null && i.previousPrice !== i.price)) &&
          (!q || [i.name, i.shop, i.faction, i.note, i.description].some((v) => v?.toLowerCase().includes(q))),
      )
      .sort(SORTERS[filters.sort])
  }, [items, filters])

  if (list.isError) return <Text c="red">{list.error.message}</Text>
  if (!data) return null
  const mine = data.isMine
  const t = data.totals
  const running = status.data?.running ?? false

  const confirmDelete = (item: WishItem) =>
    modals.openConfirmModal({
      title: 'Von der Wunschliste löschen?',
      children: <Text size="sm">{item.name}</Text>,
      labels: { confirm: 'Löschen', cancel: 'Abbrechen' },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(item.id, { onError: showError }),
    })

  const checkOne = (item: WishItem) => {
    setCheckingId(item.id)
    check.mutate(item.id, {
      onSuccess: (r) => showSuccess(r.log.join(' ') || 'Geprüft'),
      onError: showError,
      onSettled: () => setCheckingId(null),
    })
  }

  let lastCategory: WishCategory | null = null
  const statusText = running
    ? `Preisprüfung läuft … ${status.data?.done ?? 0} von ${status.data?.total ?? 0} Adressen`
    : [
        status.data?.lastRun
          ? `Zuletzt alle Preise geprüft ${formatRelative(status.data.lastRun.finishedAt)}`
          : 'Preise wurden noch nicht automatisch geprüft',
        status.data?.nextRunAt
          ? `nächste Prüfung am ${new Date(status.data.nextRunAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}`
          : 'automatische Prüfung ist aus',
      ].join(' · ')

  return (
    <Stack>
      <Group justify="space-between" align="end">
        <div>
          <Title order={2}>{mine ? 'Meine Wunschliste' : `Wunschliste von ${data.owner.displayName}`}</Title>
          <Text size="sm" c="dimmed">
            {statusText}
          </Text>
        </div>
        {mine && (
          <Group gap="xs">
            <Button onClick={() => setEditing('new')}>+ Wunsch hinzufügen</Button>
            <Button
              variant="default"
              loading={running || checkAll.isPending}
              onClick={() => checkAll.mutate(undefined, { onSuccess: () => status.refetch(), onError: showError })}
            >
              Preise jetzt prüfen
            </Button>
            <Button variant="default" onClick={() => setImporting(true)}>
              Importieren
            </Button>
            <Button variant="default" component="a" href="/api/wishlist/export">
              Exportieren
            </Button>
          </Group>
        )}
      </Group>

      <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }}>
        {[
          [t.open, 'offene Wünsche'],
          [formatMoney(t.sum), `Summe offen${t.withoutPrice ? `, ${t.withoutPrice} ohne Preis` : ''}`],
          [formatMoney(t.sumAvailable), 'davon lieferbar'],
          [t.cheaper, 'günstiger geworden'],
          [t.bought, 'gekauft'],
        ].map(([value, label]) => (
          <Paper key={String(label)} withBorder p="sm">
            <Text fw={700} size="xl" c={label === 'günstiger geworden' && t.cheaper ? 'teal' : undefined}>
              {value}
            </Text>
            <Text size="xs" c="dimmed">
              {label}
            </Text>
          </Paper>
        ))}
      </SimpleGrid>

      <Group gap="xs" wrap="wrap">
        <TextInput
          placeholder="Suchen …"
          value={filters.q}
          onChange={(e) => set({ q: e.currentTarget.value })}
          aria-label="Suchen"
          miw={200}
        />
        <Select
          placeholder="Alle Kategorien"
          clearable
          aria-label="Kategorie"
          value={filters.category || null}
          onChange={(v) => set({ category: v ?? '' })}
          data={WISH_CATEGORIES.map((c) => ({ value: c, label: WISH_CATEGORY_LABELS[c] }))}
        />
        <Select
          placeholder="Alle Fraktionen"
          clearable
          searchable
          aria-label="Fraktion"
          value={filters.faction || null}
          onChange={(v) => set({ faction: v ?? '' })}
          data={values('faction')}
        />
        <Select
          placeholder="Alle Shops"
          clearable
          searchable
          aria-label="Shop"
          value={filters.shop || null}
          onChange={(v) => set({ shop: v ?? '' })}
          data={values('shop')}
        />
        <Select
          aria-label="Status"
          allowDeselect={false}
          value={filters.state}
          onChange={(v) => set({ state: v ?? 'open' })}
          data={[
            { value: 'open', label: 'Offen' },
            { value: 'bought', label: 'Gekauft' },
            { value: 'all', label: 'Alle' },
          ]}
          w={120}
        />
        <Select
          aria-label="Sortierung"
          allowDeselect={false}
          value={filters.sort}
          onChange={(v) => set({ sort: v ?? 'category' })}
          data={SORTS}
          w={200}
        />
        <Switch
          label="nur Preisänderungen"
          checked={filters.changes}
          onChange={(e) => set({ changes: e.currentTarget.checked })}
        />
      </Group>

      {visible.length === 0 ? (
        <Text c="dimmed" ta="center" py="xl">
          {items.length
            ? 'Keine Einträge für diese Filter.'
            : mine
              ? 'Noch keine Wünsche. Füge einen hinzu oder importiere deine wunschliste.json.'
              : 'Diese Wunschliste ist leer.'}
        </Text>
      ) : (
        <Stack gap="xs">
          {visible.map((item) => {
            const heading =
              filters.sort === 'category' && item.category !== lastCategory ? WISH_CATEGORY_LABELS[item.category] : null
            lastCategory = item.category
            return (
              <Stack key={item.id} gap="xs">
                {heading && (
                  <Title order={4} mt="sm">
                    {heading}
                  </Title>
                )}
                <ItemRow
                  item={item}
                  mine={mine}
                  onEdit={() => setEditing(item)}
                  onHistory={() => setHistory(item)}
                  checking={checkingId === item.id}
                  onCheck={() => checkOne(item)}
                  onToggle={(bought) => update.mutate({ id: item.id, bought }, { onError: showError })}
                  onDelete={() => confirmDelete(item)}
                />
              </Stack>
            )
          })}
        </Stack>
      )}

      {t.shops.length > 0 && (
        <Paper withBorder p="md">
          <Title order={4} mb="xs">
            Summen je Shop
          </Title>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Shop</Table.Th>
                <Table.Th ta="right">Wünsche</Table.Th>
                <Table.Th ta="right">Summe</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {t.shops.map((s) => (
                <Table.Tr key={s.shop}>
                  <Table.Td>{s.shop}</Table.Td>
                  <Table.Td ta="right">
                    {s.count}
                    {s.withoutPrice ? ` (${s.withoutPrice} ohne Preis)` : ''}
                  </Table.Td>
                  <Table.Td ta="right">{formatMoney(s.sum)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed" mt="xs">
            Preise ohne Versand. Fremdwährungen sind mit dem Tageskurs der EZB umgerechnet (≈); der Shop kann leicht
            anders rechnen.
          </Text>
        </Paper>
      )}

      {editing && <WishItemModal item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {history && <PriceHistoryModal item={history} onClose={() => setHistory(null)} />}
      {importing && <WishImportModal onClose={() => setImporting(false)} />}
    </Stack>
  )
}
