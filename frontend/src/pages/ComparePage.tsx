import type { MiniRef, ModelDetail, PartSummary } from '@3dino/shared'
import { FIGURE_PARTS, MINIS, nearestMini } from '@3dino/shared'
import {
  ActionIcon,
  Box,
  Button,
  Checkbox,
  Combobox,
  Group,
  Image,
  InputBase,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
  useCombobox,
} from '@mantine/core'
import { useDebouncedValue, useElementSize } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../api/client.ts'
import { fetchParts, usePartMutations, useSaveSetting, useSetting } from '../api/werkstatt.ts'
import { showError, showSuccess } from '../lib/notify.ts'

interface CompareState {
  ids: number[]
  refs: string[]
  view: Record<string, 'front' | 'side' | 'top'>
  scale: Record<string, number>
  link: boolean
}
const DEFAULT: CompareState = { ids: [], refs: ['marine', 'termie'], view: {}, scale: {}, link: true }

// Kacheln des 6-Ansichten-Bilds: 1 vorne, 3 Seite (links), 5 oben. Jede Ansicht zeigt Breite × Höhe.
const VIEWS = {
  front: { tile: 1, w: 'x', h: 'z', label: 'Vorne' },
  side: { tile: 3, w: 'y', h: 'z', label: 'Seite' },
  top: { tile: 5, w: 'x', h: 'y', label: 'Oben' },
} as const

/** Größe in Prozent; eine Datei mit bekannter Größenkorrektur startet in korrigierter Größe */
const pct = (s: CompareState, m: PartSummary) =>
  s.scale[m.id] ?? (m.scaleFix ? Math.round(m.scaleFix.factor * 1000) / 10 : 100)

function RefShape({ r, px, ground, x }: { r: MiniRef; px: number; ground: number; x: number }) {
  const H = r.h * px
  const W = r.w * px
  const style = { position: 'absolute' as const, left: x, top: ground - H, fill: '#5b6472' }
  if (r.kind === 'vehicle')
    return (
      <svg style={style} width={W} height={H} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <path d="M4 92 L4 42 L18 16 L82 16 L96 42 L96 92 Z" />
      </svg>
    )
  return (
    <svg style={style} width={W} height={H} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <path d={r.kind === 'walker' ? 'M38 10h24v16H38z' : 'M50 3a9 9 0 1 1-.01 0z'} />
      <path d="M28 24h44l6 32-8 2-3-16v22l5 26H58l-6-24h-4l-6 24H28l5-26V42l-3 16-8-2z" />
      <path d="M4 94h92v5H4z" />
    </svg>
  )
}

function Stage({ s, models }: { s: CompareState; models: PartSummary[] }) {
  const { ref, width } = useElementSize()
  const H = 440
  const refs = MINIS.filter((r) => s.refs.includes(r.id))
  const dims = (m: PartSummary) => {
    const v = VIEWS[s.view[m.id] ?? 'front']
    const k = pct(s, m) / 100
    const size = m.size ?? { x: 0, y: 0, z: 0 }
    return { w: size[v.w] * k, h: size[v.h] * k, tile: v.tile }
  }
  const heights = [...refs.map((r) => r.h), ...models.map((m) => dims(m).h), 30]
  const widths = [...refs.map((r) => r.w), ...models.map((m) => dims(m).w)]
  const tall = Math.max(...heights)
  const gap = 14
  const Wd = width || 900
  const px = Math.min(
    (H - 70) / tall,
    (Wd - 70 - gap * widths.length) /
      Math.max(
        widths.reduce((a, b) => a + b, 0),
        1,
      ),
  )
  const ground = H - 44
  const step = [5, 10, 25, 50, 100, 200, 500].find((t) => t * px >= 34) ?? 1000
  const lines: number[] = []
  for (let mm = 0; mm <= tall * 1.08; mm += step) lines.push(mm)
  let x = 56
  const items: React.ReactNode[] = []
  for (const r of refs) {
    const w = Math.max(r.w * px, 74)
    items.push(
      <RefShape key={`r${r.id}`} r={r} px={px} ground={ground} x={x} />,
      <Text
        key={`rl${r.id}`}
        size="xs"
        ta="center"
        style={{ position: 'absolute', left: x, top: ground + 4, width: w }}
      >
        <b>{r.name}</b>
        <br />
        {r.h} mm
      </Text>,
    )
    x += w + gap
  }
  for (const m of models) {
    const d = dims(m)
    const span = Math.max(d.w, d.h) * 1.1 // das Bild rahmt die größere Seite mit 10 % Rand
    const size = span * px
    const col = d.tile % 3
    const row = Math.floor(d.tile / 3)
    const left = x + (d.w * px - size) / 2
    const top = ground - d.h * px - (size - d.h * px) / 2
    const w = Math.max(d.w * px, 74)
    items.push(
      <div
        key={`m${m.id}`}
        style={{
          position: 'absolute',
          left,
          top,
          width: size,
          height: size,
          backgroundImage: `url(${m.sheetUrl})`,
          backgroundSize: `${size * 3}px ${size * 2}px`,
          backgroundPosition: `${-col * size}px ${-row * size}px`,
          mixBlendMode: 'lighten',
        }}
      />,
      <Text
        key={`ml${m.id}`}
        size="xs"
        ta="center"
        style={{ position: 'absolute', left: x, top: ground + 4, width: w }}
      >
        <b>{m.title.slice(0, 22)}</b>
        <br />
        {Math.round(d.h)} mm
      </Text>,
    )
    x += w + gap
  }
  return (
    <Box ref={ref} pos="relative" h={H} bg="#0a0c0f" style={{ borderRadius: 8, overflow: 'hidden' }}>
      {lines.map((mm) => (
        <div
          key={mm}
          style={{ position: 'absolute', left: 0, right: 0, top: ground - mm * px, borderTop: '1px solid #232830' }}
        >
          <Text size="xs" c="dimmed" pl={4}>
            {mm} mm
          </Text>
        </div>
      ))}
      {items}
    </Box>
  )
}

function AddModel({ onAdd }: { onAdd: (p: PartSummary) => void }) {
  const combobox = useCombobox()
  const [q, setQ] = useState('')
  const [debounced] = useDebouncedValue(q, 250)
  const hits = useQuery({
    queryKey: ['compare-search', debounced],
    queryFn: () =>
      fetchParts({ q: debounced, limit: 8, kind: 'mesh' }).then((r) => r.items.filter((p) => p.size && p.sheetUrl)),
    enabled: debounced.trim().length > 1,
  })
  return (
    <Combobox
      store={combobox}
      onOptionSubmit={(v) => {
        const p = hits.data?.find((x) => String(x.id) === v)
        if (p) onAdd(p)
        setQ('')
        combobox.closeDropdown()
      }}
    >
      <Combobox.Target>
        <InputBase
          placeholder="Modell hinzufügen, z. B. Dreadnought"
          value={q}
          onChange={(e) => {
            setQ(e.currentTarget.value)
            combobox.openDropdown()
          }}
          aria-label="Modell hinzufügen"
          w={320}
        />
      </Combobox.Target>
      <Combobox.Dropdown hidden={!hits.data?.length}>
        <Combobox.Options>
          {hits.data?.map((p) => (
            <Combobox.Option key={p.id} value={String(p.id)}>
              <Group gap="xs" wrap="nowrap">
                {p.thumbUrl && <Image src={p.thumbUrl} w={32} h={32} fit="contain" />}
                <Text size="sm">
                  {p.title}{' '}
                  <Text span c="dimmed" size="xs">
                    ({p.modelTitle})
                  </Text>
                </Text>
              </Group>
            </Combobox.Option>
          ))}
        </Combobox.Options>
      </Combobox.Dropdown>
    </Combobox>
  )
}

/** Größenvergleich: eigene Modelle neben Referenz-Minis, alle im selben Maßstab auf einem Millimeter-Lineal */
export function ComparePage() {
  const [params, setParams] = useSearchParams()
  const stored = useSetting<CompareState>('compare')
  const saveSetting = useSaveSetting()
  const [s, setS] = useState<CompareState | null>(null)
  const [models, setModels] = useState<PartSummary[]>([])
  const scale = usePartMutations(0).scale

  // Gespeicherten Stand laden und Teile aus der Adresse (?ids=1,2) dazunehmen
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal nach dem Laden
  useEffect(() => {
    if (!stored.isSuccess || s) return
    const fromUrl = (params.get('ids') ?? '')
      .split(',')
      .map(Number)
      .filter((n) => n > 0)
    const base = { ...DEFAULT, ...(stored.data ?? {}) }
    const next = { ...base, ids: [...new Set([...base.ids, ...fromUrl])] }
    setS(next)
    if (fromUrl.length) setParams({}, { replace: true })
    void loadModels(next.ids)
  }, [stored.isSuccess])

  const loadModels = async (ids: number[]) => {
    const parts = await Promise.all(
      ids.map((id) =>
        api
          .get<{ part: PartSummary }>(`/api/parts/${id}`)
          .then((r) => r.part)
          .catch(() => null),
      ),
    )
    setModels(parts.filter((p): p is PartSummary => Boolean(p?.size && p.sheetUrl)))
  }
  const update = (next: CompareState) => {
    setS(next)
    saveSetting.mutate({ key: 'compare', value: next })
  }
  if (!s) return null

  const setPct = (m: PartSummary, value: number) => {
    const r = value / pct(s, m)
    const scaleNext = { ...s.scale }
    for (const x of s.link ? models.filter((o) => o.modelId === m.modelId) : [m])
      scaleNext[x.id] = Math.round(pct(s, x) * r * 10) / 10
    scaleNext[m.id] = value
    update({ ...s, scale: scaleNext })
  }
  const marine = MINIS.find((r) => r.id === 'marine') as MiniRef
  const keep = async (m: PartSummary) => {
    const r = pct(s, m) / 100 / (m.scaleFix?.factor ?? 1)
    try {
      // verknüpft: alle Teile des Kits ändern sich um denselben Faktor, damit später getauschte Teile passen
      const parts = s.link
        ? (await api.get<{ model: ModelDetail }>(`/api/models/${m.modelId}`)).model.files.filter((f) => f.size)
        : [m]
      await scale.mutateAsync(parts.map((x) => ({ fileId: x.id, factor: (x.scaleFix?.factor ?? 1) * r })))
      const nextScale = { ...s.scale }
      for (const x of parts) delete nextScale[x.id]
      update({ ...s, scale: nextScale })
      await loadModels(s.ids)
      showSuccess('Größe für Export und Plattenplaner übernommen')
    } catch (e) {
      showError(e)
    }
  }

  return (
    <Stack>
      <Title order={2}>Größenvergleich</Title>
      <Group gap="md">
        {MINIS.map((r) => (
          <Tooltip key={r.id} label={`${r.how}${r.base ? `, Base ${r.base}` : ''}`}>
            <Checkbox
              label={r.name}
              checked={s.refs.includes(r.id)}
              onChange={(e) =>
                update({ ...s, refs: e.currentTarget.checked ? [...s.refs, r.id] : s.refs.filter((x) => x !== r.id) })
              }
            />
          </Tooltip>
        ))}
      </Group>
      <Group>
        <AddModel
          onAdd={(p) => {
            if (s.ids.includes(p.id)) return
            update({ ...s, ids: [...s.ids, p.id] })
            setModels((ms) => [...ms, p])
          }}
        />
        <Checkbox
          label="Teile eines Kits gleich groß halten"
          checked={s.link}
          onChange={(e) => update({ ...s, link: e.currentTarget.checked })}
        />
      </Group>
      <Stage s={s} models={models} />
      {models.length > 0 && (
        <Table.ScrollContainer minWidth={800}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Modell</Table.Th>
                <Table.Th>Größe</Table.Th>
                <Table.Th>Im Vergleich zu echten Minis</Table.Th>
                <Table.Th>Ansicht</Table.Th>
                <Table.Th>Maßstab</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {models.map((m) => {
                const size = m.size ?? { x: 0, y: 0, z: 0 }
                const big = Math.max(size.x, size.y, size.z)
                const k = pct(s, m) / 100
                const n = m.part && FIGURE_PARTS.includes(m.part) ? nearestMini(size, k) : null
                const fit = (marine.h / big) * 100
                const exact = Math.abs(k - (m.scaleFix?.factor ?? 1)) < 0.001
                return (
                  <Table.Tr key={m.id}>
                    <Table.Td>
                      <Text size="sm">{m.title}</Text>
                      <Text size="xs" c="dimmed">
                        {m.modelTitle}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {Math.round(size.x * k)} × {Math.round(size.y * k)} × {Math.round(size.z * k)} mm
                      </Text>
                      {k !== 1 && (
                        <Text size="xs" c="dimmed">
                          Datei: {Math.round(big)} mm
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">
                        {n
                          ? `${n.ratio >= 0.95 && n.ratio <= 1.05 ? 'Etwa so groß wie' : `${n.ratio.toLocaleString('de-DE', { maximumFractionDigits: 2 })}× so groß wie`} ein ${n.ref.name}`
                          : 'im Bild vergleichen'}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Select
                        aria-label="Ansicht"
                        size="xs"
                        w={100}
                        data={Object.entries(VIEWS).map(([id, v]) => ({ value: id, label: v.label }))}
                        value={s.view[m.id] ?? 'front'}
                        onChange={(v) => update({ ...s, view: { ...s.view, [m.id]: (v ?? 'front') as 'front' } })}
                        allowDeselect={false}
                      />
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        <NumberInput
                          aria-label="Maßstab in Prozent"
                          size="xs"
                          w={90}
                          min={1}
                          max={2000}
                          suffix=" %"
                          value={pct(s, m)}
                          onChange={(v) => setPct(m, Math.max(1, Number(v) || 100))}
                        />
                        <Tooltip label={`Längste Seite auf ${marine.h} mm`}>
                          <Button size="compact-xs" variant="subtle" onClick={() => setPct(m, Math.round(fit))}>
                            wie Marine ({Math.round(fit)} %)
                          </Button>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        <Button size="compact-xs" variant="default" disabled={exact} onClick={() => keep(m)}>
                          Für Export übernehmen
                        </Button>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label="Entfernen"
                          onClick={() => {
                            update({ ...s, ids: s.ids.filter((x) => x !== m.id) })
                            setModels((ms) => ms.filter((x) => x.id !== m.id))
                          }}
                        >
                          ×
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                )
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Text size="sm" c="dimmed">
        Referenzgrößen sind typisch, nicht offiziell: Heroic-Minis schwanken, erhobene Waffen machen größer. Fahre über
        einen Namen oben, um zu sehen, woher die Zahl kommt.
      </Text>
    </Stack>
  )
}
