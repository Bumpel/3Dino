import type { PartSummary } from '@3dino/shared'
import {
  Alert,
  Anchor,
  Box,
  Button,
  Card,
  Checkbox,
  Grid,
  Group,
  Image,
  NumberInput,
  ScrollArea,
  Stack,
  Text,
  Title,
  Tooltip,
} from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { useModel, useModelMutations } from '../api/queries.ts'
import { usePartMutations, usePrintListMutations, useSaveSetting, useSetting } from '../api/werkstatt.ts'
import { showError, showSuccess } from '../lib/notify.ts'
import { ASSEMBLY_HINT, type AsmSaved, type AsmState, AssemblyEngine } from '../tools/assembly/engine.ts'

/** Ganzes Kit in 3D: alle Teile zusammen anschauen, anordnen, Größe anpassen */
export function AssemblyPage() {
  const id = Number(useParams().id)
  const model = useModel(id)
  const saved = useSetting<AsmSaved>(`assembly:${id}`)
  const saveSetting = useSaveSetting()
  const printList = usePrintListMutations()
  const { scale } = usePartMutations(0)
  const { setThumbnail } = useModelMutations(id)
  const stage = useRef<HTMLDivElement>(null)
  const engine = useRef<AssemblyEngine | null>(null)
  const [st, setSt] = useState<AsmState | null>(null)
  const [note, setNote] = useState('')
  const [webglError, setWebglError] = useState(false)

  const m = model.data
  const models: PartSummary[] =
    m?.files.filter((f) => f.triangles !== null && !f.analysisError && f.kind !== 'image') ?? []
  const ready = Boolean(m && saved.isSuccess)

  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal, sobald Kit und Anordnung geladen sind
  useEffect(() => {
    if (!ready || !stage.current) return
    let e: AssemblyEngine
    try {
      e = new AssemblyEngine(
        stage.current,
        () => setSt(e.state()),
        (s) =>
          saveSetting.mutate(
            { key: `assembly:${id}`, value: s },
            { onError: () => showError(new Error('Die Anordnung konnte nicht gespeichert werden.')) },
          ),
      )
    } catch {
      setWebglError(true)
      return
    }
    engine.current = e
    void e.start(models, saved.data ?? null).then((n) => setNote(n))
    return () => {
      e.dispose()
      engine.current = null
    }
  }, [ready, id])

  if (model.isError) return <Text c="red">{model.error.message}</Text>
  if (!m) return null
  const e = engine.current
  const byId = new Map(st?.parts.map((p) => [p.id, p]) ?? [])
  const dirs = new Map<string, PartSummary[]>()
  for (const p of models) dirs.set(p.dir, [...(dirs.get(p.dir) ?? []), p])

  return (
    <Grid gutter="md">
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="xs">
          <Anchor component={Link} to={`/models/${id}`} size="sm" c="dimmed">
            ← {m.title}
          </Anchor>
          <Group gap={4}>
            <Button size="xs" variant="default" onClick={() => e?.show(() => true)}>
              Alle
            </Button>
            <Button size="xs" variant="default" onClick={() => e?.show(() => false)}>
              Keine
            </Button>
            <Tooltip label="Vorgestützte Kopien weglassen">
              <Button size="xs" variant="default" onClick={() => e?.show((p) => p.support !== 'presupported')}>
                Ohne Supports
              </Button>
            </Tooltip>
          </Group>
          <ScrollArea h="min(70vh, 720px)">
            {[...dirs.entries()].map(([dir, list]) => (
              <Stack key={dir || '-'} gap={2} mb="xs">
                {dirs.size > 1 && (
                  <Text size="xs" c="dimmed" fw={700}>
                    {dir.split('/').pop() || 'Oberste Ebene'}
                  </Text>
                )}
                {list.map((p) => {
                  const s = byId.get(p.id)
                  return (
                    <Group
                      key={p.id}
                      gap={6}
                      wrap="nowrap"
                      p={2}
                      style={{
                        borderRadius: 4,
                        background: st?.selected === p.id ? 'var(--mantine-color-gold-9)' : undefined,
                      }}
                    >
                      <Checkbox
                        aria-label={`${p.title} zeigen`}
                        checked={s?.on ?? false}
                        onChange={(ev) => e?.toggle(p.id, ev.currentTarget.checked)}
                      />
                      {p.thumbUrl && <Image src={p.thumbUrl} w={28} h={28} fit="contain" bg="#0a0c0f" />}
                      <Text size="xs" truncate style={{ flex: 1, cursor: 'pointer' }} onClick={() => e?.select(p.id)}>
                        {p.title}
                      </Text>
                      <Text size="xs" c={s?.failed ? 'red' : 'dimmed'}>
                        {s?.failed ? 'Fehler' : s?.loading ? '…' : ''}
                      </Text>
                    </Group>
                  )
                })}
              </Stack>
            ))}
          </ScrollArea>
        </Stack>
      </Grid.Col>
      <Grid.Col span={{ base: 12, md: 9 }}>
        <Stack gap="xs">
          <Title order={3}>{m.title} in 3D</Title>
          <Group gap="xs">
            <Tooltip label="Jedes Teil dort, wo seine Datei es hinlegt">
              <Button size="xs" variant="default" onClick={() => e?.layoutFiles()}>
                Wie in den Dateien
              </Button>
            </Tooltip>
            <Button size="xs" variant="default" onClick={() => e?.layoutSide()}>
              Nebeneinander
            </Button>
            <Text size="xs">Alles drehen:</Text>
            {(['x', 'y', 'z'] as const).map((a) => (
              <Button key={a} size="compact-xs" variant="default" onClick={() => e?.turnAll(a)}>
                {a.toUpperCase()}
              </Button>
            ))}
            <Button size="xs" variant="default" onClick={() => e?.frame()}>
              Ansicht zurücksetzen
            </Button>
            <Button size="xs" variant={st?.colors ? 'light' : 'default'} onClick={() => e?.setColors(!st?.colors)}>
              Teile einfärben
            </Button>
            <Button size="xs" variant="default" disabled={!st?.canUndo} onClick={() => e?.step(false)} title="Strg+Z">
              ↶
            </Button>
            <Button size="xs" variant="default" disabled={!st?.canRedo} onClick={() => e?.step(true)} title="Strg+Y">
              ↷
            </Button>
            <NumberInput
              size="xs"
              w={110}
              aria-label="Größe in Prozent"
              suffix=" %"
              min={1}
              max={2000}
              value={st?.sizePct ?? 100}
              onBlur={(ev) => e?.setSize(Number(ev.currentTarget.value.replace(/[^0-9.,]/g, '').replace(',', '.')))}
            />
            <Tooltip label="Ändert man die Größe eines Teils, ändern sich alle Teile des Kits genauso">
              <Checkbox
                size="xs"
                label="Alle Teile gleich groß halten"
                checked={st?.link ?? true}
                onChange={(ev) => e?.setLink(ev.currentTarget.checked)}
              />
            </Tooltip>
          </Group>
          <Group gap="xs">
            {m.canEdit && (
              <Tooltip label="Export und Plattenplaner nehmen diese Größen, wenn Größenkorrekturen an sind">
                <Button
                  size="xs"
                  variant="light"
                  onClick={() =>
                    e &&
                    scale.mutate(e.scales(), {
                      onSuccess: () => showSuccess('Gespeichert. Beim Export „Größenkorrekturen anwenden“ ankreuzen.'),
                      onError: showError,
                    })
                  }
                >
                  Diese Größen zum Drucken nehmen
                </Button>
              </Tooltip>
            )}
            <Button
              size="xs"
              variant="default"
              onClick={() =>
                e &&
                printList.add.mutate(e.shownIds(), { onSuccess: (r) => showSuccess(`${r.added} Teile zur Druckliste`) })
              }
            >
              Gezeigte Teile zur Druckliste
            </Button>
            {m.canEdit && (
              <Button
                size="xs"
                variant="default"
                onClick={async () => {
                  const blob = await e?.capture()
                  if (blob)
                    setThumbnail.mutate(blob, {
                      onSuccess: () => showSuccess('Titelbild gespeichert'),
                      onError: showError,
                    })
                }}
              >
                Ansicht als Titelbild
              </Button>
            )}
          </Group>
          {webglError ? (
            <Alert color="red">
              3D geht in diesem Browser gerade nicht. Seite neu laden oder Hardwarebeschleunigung einschalten.
            </Alert>
          ) : (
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
                      {models.find((p) => p.id === st.selected)?.title}
                    </Text>
                    {(['translate', 'rotate', 'scale'] as const).map((md) => (
                      <Button
                        key={md}
                        size="compact-xs"
                        variant={st.mode === md ? 'filled' : 'default'}
                        onClick={() => e?.setMode(md)}
                      >
                        {{ translate: 'Verschieben (W)', rotate: 'Drehen (E)', scale: 'Größe (R)' }[md]}
                      </Button>
                    ))}
                  </Group>
                </Card>
              )}
              <Text
                size="xs"
                c="dimmed"
                pos="absolute"
                bottom={8}
                left={10}
                style={{ zIndex: 2, pointerEvents: 'none' }}
              >
                {ASSEMBLY_HINT}
              </Text>
            </Box>
          )}
          {(st?.loading || note) && <Alert color="gray">{st?.loading || note}</Alert>}
          {!models.length && <Alert color="yellow">Dieses Kit hat keine Teile, die sich in 3D zeigen lassen.</Alert>}
        </Stack>
      </Grid.Col>
    </Grid>
  )
}
