import type { ListDetail, PartSummary } from '@3dino/shared'
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Grid,
  Group,
  Image,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api, downloadPost } from '../api/client.ts'
import { useMe, useModelFacets } from '../api/queries.ts'
import { fetchRandom, fetchSockets, useListMutations, usePrintListMutations } from '../api/werkstatt.ts'
import { PartPicker } from '../components/builder/PartPicker.tsx'
import { showError, showSuccess } from '../lib/notify.ts'
import {
  COLORS,
  type EngineState,
  KitbashEngine,
  type SavedPart,
  SLOTS,
  type SlotId,
  slotFor,
  slotKind,
  slotLabel,
} from '../tools/kitbash/engine.ts'

interface Draft {
  name: string
  listId: number | null
  parts: SavedPart[]
}
const draftKey = (userId: number) => `3dino:kitbash-draft:${userId}`
const readDraft = (userId: number): Draft | null => {
  try {
    return JSON.parse(localStorage.getItem(draftKey(userId)) ?? 'null')
  } catch {
    return null
  }
}
const meshUrl = (p: PartSummary | { id: number }) =>
  `/api/parts/${p.id}/stl?lite=${'triangles' in p && (p.triangles ?? 0) > 400_000 ? 400_000 : 0}`
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`
const PARTNER: Partial<Record<SlotId, SlotId>> = { armL: 'armR', armR: 'armL', padL: 'padR', padR: 'padL' }

/** Kitbash: Teile verschiedener Kits zu einer Figur zusammensetzen, speichern und als STLs exportieren */
export function KitbashPage() {
  const me = useMe().data
  const facets = useModelFacets().data
  const [params, setParams] = useSearchParams()
  const stage = useRef<HTMLDivElement>(null)
  const engine = useRef<KitbashEngine | null>(null)
  const [st, setSt] = useState<EngineState | null>(null)
  const [name, setName] = useState('Mein Kitbash')
  const [listId, setListId] = useState<number | null>(null)
  const [picker, setPicker] = useState<SlotId | null>(null)
  const [faction, setFaction] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const { save } = useListMutations()
  const printList = usePrintListMutations()
  const nameRef = useRef({ name, listId })
  nameRef.current = { name, listId }

  const writeDraft = () => {
    if (!me || !engine.current) return
    const d: Draft = { ...nameRef.current, parts: engine.current.saved() }
    try {
      localStorage.setItem(draftKey(me.id), JSON.stringify(d))
    } catch {}
  }

  // Szene aufbauen; Entwurf, gespeicherte Liste (?list=) oder ein neues Teil (?add=) laden
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Benutzer
  useEffect(() => {
    if (!me || !stage.current) return
    const e = new KitbashEngine(stage.current, {
      meshUrl,
      sockets: fetchSockets,
      onChange: () => {
        setSt(e.state())
        writeDraft()
      },
      onError: (m) => showError(new Error(m)),
    })
    engine.current = e
    setSt(e.state())
    ;(async () => {
      let d = readDraft(me.id) ?? { name: 'Mein Kitbash', listId: null, parts: [] }
      const listParam = Number(params.get('list'))
      const add = Number(params.get('add'))
      try {
        if (listParam) {
          const { list } = await api.get<{ list: ListDetail }>(`/api/lists/${listParam}`)
          d = {
            name: list.name,
            listId: list.id,
            parts: list.items.map((i) => ({
              slot: (i.slot as SlotId) ?? 'extra1',
              id: i.fileId,
              auto: Boolean(i.auto),
              matrix: Array.isArray(i.matrix) ? (i.matrix as number[]) : null,
            })),
          }
          if (list.missing) setStatus(`${list.missing} Teile dieses Kitbash gibt es nicht mehr in der Bibliothek.`)
        }
        if (add) {
          const { part } = await api.get<{ part: PartSummary }>(`/api/parts/${add}`)
          const slot = slotFor(part.part, (s) => d.parts.some((p) => p.slot === s))
          d.parts = [...d.parts.filter((p) => p.slot !== slot), { slot, id: part.id, auto: true, matrix: null }]
        }
        if (listParam || add) setParams({}, { replace: true })
        setName(d.name)
        setListId(d.listId)
        nameRef.current = { name: d.name, listId: d.listId }
        const infos = d.parts.length
          ? (
              await Promise.all(
                d.parts.map((p) =>
                  api
                    .get<{ part: PartSummary }>(`/api/parts/${p.id}`)
                    .then((r) => r.part)
                    .catch(() => null),
                ),
              )
            ).filter((x): x is PartSummary => x !== null)
          : []
        const known = new Set(infos.map((i) => i.id))
        if (d.parts.length) setStatus((s) => s || 'Teile werden geladen …')
        await e.load(
          d.parts.filter((p) => known.has(p.id)),
          infos,
        )
        setStatus((s) => (s === 'Teile werden geladen …' ? '' : s))
      } catch (err) {
        showError(err)
      }
    })()
    return () => {
      writeDraft()
      e.dispose()
      engine.current = null
    }
  }, [me?.id])

  // Name und Liste gehören auch in den Entwurf
  // biome-ignore lint/correctness/useExhaustiveDependencies: bei jeder Änderung von Name oder Liste speichern
  useEffect(writeDraft, [name, listId])

  const e = engine.current
  const has = (s: SlotId) => st?.parts.find((p) => p.slot === s)
  const pickerSuggest = (slot: SlotId) => {
    const kind = slotKind(slot)
    const partner = PARTNER[slot]
    const torso = has('torso')
    const legs = has('legs')
    const other = partner ? has(partner) : undefined
    if (!kind || !(torso || legs || other)) return null
    return { part: kind, body: torso?.id, legs: legs?.id, other: other?.id }
  }

  const saveList = async () => {
    if (!e) return
    try {
      const r = await save.mutateAsync({
        id: listId ?? undefined,
        name,
        kind: 'kitbash',
        items: e.saved().map((p) => ({ fileId: p.id, slot: p.slot, auto: p.auto, matrix: p.matrix ?? null })),
        thumbnail: e.thumbnail(),
      })
      setListId(r.id)
      setStatus(`Gespeichert als „${name}“ (unter Meine Listen)`)
    } catch (err) {
      showError(err)
    }
  }
  const exportZip = async () => {
    if (!e) return
    const parts = e.baked()
    if (!parts.length) return setStatus('Erst ein paar Teile einsetzen.')
    setBusy(true)
    try {
      await downloadPost('/api/export/kitbash', { name, parts })
      setStatus(`${parts.length} Teile und ein zusammengesetztes STL exportiert.`)
    } catch (err) {
      showError(err)
    } finally {
      setBusy(false)
    }
  }
  const surprise = async () => {
    if (!e) return
    setStatus('Teile werden ausgesucht …')
    await e.batch(async () => {
      for (const [slot, , kind] of SLOTS.filter((x) =>
        ['legs', 'torso', 'head', 'backpack', 'armR', 'armL', 'padR', 'padL'].includes(x[0]),
      )) {
        const m = await fetchRandom({ part: kind, faction: faction ?? undefined }).catch(() => null)
        if (m && engine.current) await e.fill(slot, m)
      }
    })
    setStatus('Zufällig ausgesucht. Dreh oder tausch, was nicht passt.')
  }
  const newBuild = () => {
    e?.clear()
    setName('Mein Kitbash')
    setListId(null)
    setStatus('')
  }

  return (
    <Grid gutter="md">
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap={4}>
          {SLOTS.map(([id, label]) => {
            const p = has(id)
            const on = st?.selected === id
            return (
              <Paper
                key={id}
                withBorder
                p={4}
                style={{
                  outline: on ? '2px solid var(--mantine-color-gold-5)' : undefined,
                  borderLeft: `4px solid ${hex(COLORS[id])}`,
                }}
              >
                <Group wrap="nowrap" gap="xs">
                  <UnstyledButton
                    style={{ flex: 1, minWidth: 0 }}
                    onClick={() => (p ? e?.select(id) : setPicker(id))}
                    onDoubleClick={() => setPicker(id)}
                    aria-label={p ? `${label} auswählen` : `${label} wählen`}
                  >
                    <Group wrap="nowrap" gap="xs">
                      {p?.info?.thumbUrl ? (
                        <Image src={p.info.thumbUrl} w={36} h={36} fit="contain" bg="#0a0c0f" radius="sm" />
                      ) : (
                        <Box w={36} h={36} style={{ display: 'grid', placeItems: 'center' }}>
                          +
                        </Box>
                      )}
                      <div style={{ minWidth: 0 }}>
                        <Text size="sm" fw={600}>
                          {label}
                        </Text>
                        {p && (
                          <Text size="xs" c="dimmed" truncate>
                            {p.info?.title ?? 'Lädt …'}
                          </Text>
                        )}
                      </div>
                    </Group>
                  </UnstyledButton>
                  {p && (
                    <>
                      <Tooltip label="Tauschen">
                        <ActionIcon
                          variant="subtle"
                          size="sm"
                          onClick={() => setPicker(id)}
                          aria-label={`${label} tauschen`}
                        >
                          ⇄
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label="Entfernen">
                        <ActionIcon
                          variant="subtle"
                          size="sm"
                          color="red"
                          onClick={() => e?.remove(id)}
                          aria-label={`${label} entfernen`}
                        >
                          ×
                        </ActionIcon>
                      </Tooltip>
                    </>
                  )}
                </Group>
              </Paper>
            )
          })}
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 9 }}>
        <Stack gap="xs">
          <Group gap="xs">
            <TextInput
              aria-label="Name des Kitbash"
              value={name}
              onChange={(ev) => setName(ev.currentTarget.value)}
              w={220}
            />
            <Button onClick={saveList} loading={save.isPending}>
              Speichern
            </Button>
            <Button variant="default" onClick={exportZip} loading={busy}>
              STLs exportieren
            </Button>
            <Button
              variant="default"
              onClick={() =>
                st?.parts.length &&
                printList.add.mutate(
                  st.parts.map((p) => p.id),
                  { onSuccess: () => showSuccess('Originalteile in der Druckliste') },
                )
              }
            >
              Zur Druckliste
            </Button>
            <Button variant={st?.figure ? 'light' : 'default'} onClick={() => e?.toggleFigure()}>
              Maßstabsfigur
            </Button>
            <Button variant="default" disabled={!st?.canUndo} onClick={() => e?.undo(false)} title="Strg+Z">
              ↶
            </Button>
            <Button variant="default" disabled={!st?.canRedo} onClick={() => e?.undo(true)} title="Strg+Y">
              ↷
            </Button>
            <Button variant="subtle" onClick={newBuild}>
              Neu
            </Button>
            <Button variant="light" onClick={surprise}>
              Überrasch mich
            </Button>
            <Select
              aria-label="Fraktion für Überrasch mich"
              placeholder="Jede Fraktion"
              clearable
              w={170}
              data={(facets?.factions ?? []).map((f) => f.value)}
              value={faction}
              onChange={setFaction}
            />
            <Checkbox
              label="Farben je Slot"
              checked={st?.colors ?? true}
              onChange={(ev) => e?.setColors(ev.currentTarget.checked)}
            />
          </Group>
          <Box
            ref={stage}
            data-local-undo
            pos="relative"
            h="min(70vh, 720px)"
            bg="#0a0c0f"
            style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--mantine-color-dark-4)' }}
          >
            {st?.selected && (
              <Card pos="absolute" top={8} left={8} p={6} withBorder style={{ zIndex: 2 }}>
                <Group gap={4}>
                  <Text size="sm" fw={700} mr={4}>
                    {slotLabel(st.selected)}
                  </Text>
                  {(['translate', 'rotate', 'scale'] as const).map((m) => (
                    <Button
                      key={m}
                      size="compact-xs"
                      variant={st.mode === m ? 'filled' : 'default'}
                      onClick={() => e?.setMode(m)}
                    >
                      {{ translate: 'Verschieben (W)', rotate: 'Drehen (E)', scale: 'Größe (R)' }[m]}
                    </Button>
                  ))}
                  <Text size="xs" c="dimmed">
                    {st.sizePct} %
                  </Text>
                  <Text size="xs" ml={6}>
                    90° drehen:
                  </Text>
                  {(['x', 'y', 'z'] as const).map((a) => (
                    <Button key={a} size="compact-xs" variant="default" onClick={() => e?.turn(a)}>
                      {a.toUpperCase()}
                    </Button>
                  ))}
                  <Button size="compact-xs" variant="default" onClick={() => e?.mirror()}>
                    Spiegeln
                  </Button>
                  <Tooltip label="Erst eine Stelle an diesem Teil anklicken, dann die Stelle, an die es soll">
                    <Button
                      size="compact-xs"
                      variant={st.snapping ? 'filled' : 'default'}
                      onClick={() => e?.startSnap()}
                    >
                      Andocken
                    </Button>
                  </Tooltip>
                  <Tooltip label="Danach anklicken, wo das Teil hin soll">
                    <Button
                      size="compact-xs"
                      variant={st.surface ? 'filled' : 'default'}
                      onClick={() => e?.toggleSurface()}
                    >
                      Auf Oberfläche setzen
                    </Button>
                  </Tooltip>
                  <Button size="compact-xs" variant="default" onClick={() => e?.autoPlace()}>
                    Automatisch platzieren
                  </Button>
                </Group>
              </Card>
            )}
            <Text size="xs" c="dimmed" pos="absolute" bottom={8} left={10} style={{ zIndex: 2, pointerEvents: 'none' }}>
              {st?.parts.length ? st.hint : 'Links einen Slot anklicken und ein Teil wählen.'}
            </Text>
          </Box>
          {status && <Alert color="gray">{status}</Alert>}
        </Stack>
      </Grid.Col>
      {picker && (
        <PartPicker
          opened
          title={slotLabel(picker)}
          kind={slotKind(picker)}
          suggest={pickerSuggest(picker)}
          onPick={(p) => {
            void e?.fill(picker, p)
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </Grid>
  )
}
