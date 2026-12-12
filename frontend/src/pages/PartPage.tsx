import type { PartDetail } from '@3dino/shared'
import { FIGURE_PARTS, PART_LABELS, PART_TYPES, SUPPORT_LABELS } from '@3dino/shared'
import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Card,
  Checkbox,
  Collapse,
  FileButton,
  Grid,
  Group,
  Image,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { modals } from '@mantine/modals'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import {
  useLogMutations,
  usePart,
  usePartMutations,
  usePhotoMutations,
  usePrintListMutations,
  useRecipeMutations,
  useSetMark,
  useSimilar,
} from '../api/werkstatt.ts'
import { AddToListButton } from '../components/catalog/AddToListButton.tsx'
import { LogForm } from '../components/catalog/LogForm.tsx'
import { MarkControls } from '../components/catalog/MarkControls.tsx'
import { PartBadges, PartCard } from '../components/catalog/PartCard.tsx'
import { ModelViewer } from '../components/ModelViewer.tsx'
import { formatBytes, formatSize } from '../lib/format.ts'
import { realSize } from '../lib/minis.ts'
import { showError, showSuccess } from '../lib/notify.ts'
import { shrinkPhoto } from '../lib/photo.ts'
import { pushUndo } from '../lib/undo.ts'

const mm = (v: number | null) => (v === null ? '' : `${v.toLocaleString('de-DE', { maximumFractionDigits: 1 })} mm`)

function StatsTable({ p }: { p: PartDetail }) {
  const hasMesh = p.triangles !== null && !p.analysisError
  const rows: [string, string | null | undefined][] = [
    ['Größe', formatSize(p.size)],
    [
      'Größenkorrektur',
      p.scaleFix
        ? `Etwa ${mm(p.scaleFix.toMm)} bei ×${Number(p.scaleFix.factor.toPrecision(3))}. Grund: ${p.scaleFix.why}. Beim Export „Größenkorrekturen anwenden“ ankreuzen.`
        : null,
    ],
    [
      'Echte Mini-Größe',
      p.part && FIGURE_PARTS.includes(p.part) && hasMesh ? realSize(p.size, p.scaleFix?.factor ?? 1) : null,
    ],
    ['Base', p.baseMm],
    ['Stücke', p.shells === null ? null : String(p.shells)],
    ['Dreiecke', p.triangles?.toLocaleString('de-DE')],
    [
      'Volumen',
      p.volumeMm3 !== null ? `${(p.volumeMm3 / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} ml` : null,
    ],
    [
      'Teil',
      `${p.part ? (PART_LABELS[p.part] ?? p.part) : 'nicht gesetzt'}${p.checked ? ' (mit eigenen Augen geprüft)' : ''}`,
    ],
    ['Supports', p.support ? SUPPORT_LABELS[p.support] : null],
    ['Tags', p.tags],
    [
      'Datei',
      `.${p.format} · ${formatBytes(p.sizeBytes)}${p.kind === 'slicer' && hasMesh ? ' (Slicer-Datei: Modell ohne Supports dargestellt)' : ''}`,
    ],
    [
      'Wasserdicht',
      p.openEdges === null ? null : p.openEdges ? `Nein, ${p.openEdges.toLocaleString('de-DE')} offene Kanten` : 'Ja',
    ],
    ['Ordner im Kit', p.dir],
    ['Fehler', p.analysisError],
  ]
  return (
    <Table>
      <Table.Tbody>
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <Table.Tr key={k}>
              <Table.Td c="dimmed" w={150}>
                {k}
              </Table.Td>
              <Table.Td>{v}</Table.Td>
            </Table.Tr>
          ))}
      </Table.Tbody>
    </Table>
  )
}

function EditForm({ p, onDone }: { p: PartDetail; onDone: () => void }) {
  const { update, reset } = usePartMutations(p.id)
  const [title, setTitle] = useState(p.title)
  const [part, setPart] = useState<string | null>(p.part)
  const [support, setSupport] = useState<string | null>(p.support)
  const [tags, setTags] = useState(p.tags ?? '')
  const [checked, setChecked] = useState(p.checked)
  const save = () => {
    const before = { title: p.title, part: p.part, support: p.support, tags: p.tags, checked: p.checked }
    const after = { title, part, support, tags: tags || null, checked }
    update.mutate(after as never, {
      onSuccess: () => {
        pushUndo({
          label: `Änderung an ${p.title}`,
          undo: () => update.mutateAsync(before as never),
          redo: () => update.mutateAsync(after as never),
        })
        showSuccess('Gespeichert (Strg+Z macht es rückgängig)')
        onDone()
      },
      onError: showError,
    })
  }
  return (
    <Stack>
      <TextInput label="Name" value={title} onChange={(e) => setTitle(e.currentTarget.value)} />
      <Select
        label="Teil"
        clearable
        searchable
        data={PART_TYPES.map((t) => ({ value: t, label: PART_LABELS[t] ?? t }))}
        value={part}
        onChange={setPart}
      />
      <Select
        label="Supports"
        clearable
        data={[
          { value: 'presupported', label: 'Vorgestützt' },
          { value: 'unsupported', label: 'Ohne Supports' },
        ]}
        value={support}
        onChange={setSupport}
      />
      <TextInput
        label="Tags (mit Komma getrennt)"
        description="„do not print“ = nicht drucken, „check size“ = Größe prüfen, „uncertain“ = unsicher"
        value={tags}
        onChange={(e) => setTags(e.currentTarget.value)}
      />
      <Checkbox
        label="Mit eigenen Augen geprüft"
        checked={checked}
        onChange={(e) => setChecked(e.currentTarget.checked)}
      />
      <Group justify="space-between">
        <Button
          variant="subtle"
          color="gray"
          onClick={() =>
            reset.mutate(undefined, {
              onSuccess: () => {
                showSuccess('Automatische Erkennung wiederhergestellt')
                onDone()
              },
            })
          }
        >
          Auf automatische Erkennung zurücksetzen
        </Button>
        <Button onClick={save} loading={update.isPending}>
          Speichern
        </Button>
      </Group>
    </Stack>
  )
}

function ScaleForm({ p, onDone }: { p: PartDetail; onDone: () => void }) {
  const { scale } = usePartMutations(p.id)
  const big = p.size ? Math.max(p.size.x, p.size.y, p.size.z) : 0
  const [target, setTarget] = useState<number | string>(Math.round(big * (p.scaleFix?.factor ?? 1) * 10) / 10)
  const factor = big ? Number(target) / big : 1
  return (
    <Stack>
      <Text size="sm">
        Die Datei ist {mm(big)} groß (längste Seite). Wie groß soll das Teil wirklich sein? Die Datei wird nicht
        verändert; der Faktor gilt beim Export und im Plattenplaner.
      </Text>
      <NumberInput label="Richtige Größe (mm)" value={target} onChange={setTarget} min={0.1} decimalScale={1} />
      <Text size="sm" c="dimmed">
        Faktor ×{Number(factor.toPrecision(3))}
      </Text>
      <Group justify="space-between">
        <Button
          variant="subtle"
          onClick={() =>
            scale.mutate([{ fileId: p.id, factor: 1 }], {
              onSuccess: () => {
                showSuccess('Größe stimmt')
                onDone()
              },
            })
          }
        >
          Die Größe der Datei stimmt
        </Button>
        <Button
          disabled={!Number.isFinite(factor) || factor <= 0}
          onClick={() =>
            scale.mutate([{ fileId: p.id, factor }], {
              onSuccess: () => {
                showSuccess('Größe gespeichert')
                onDone()
              },
              onError: showError,
            })
          }
        >
          Speichern
        </Button>
      </Group>
    </Stack>
  )
}

function FlagForm({ p, onDone }: { p: PartDetail; onDone: () => void }) {
  const { flag } = usePartMutations(p.id)
  const [suggested, setSuggested] = useState<string | null>(null)
  const [note, setNote] = useState('')
  return (
    <Stack>
      <Select
        label="Was sollte es sein? (optional)"
        clearable
        data={PART_TYPES.map((t) => ({ value: t, label: PART_LABELS[t] ?? t }))}
        value={suggested}
        onChange={setSuggested}
      />
      <TextInput
        label="Notiz (optional)"
        placeholder="z. B.: das ist ein Rucksack, kein Torso"
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <Button
        onClick={() =>
          flag.mutate(
            { suggestedPart: suggested as never, note },
            {
              onSuccess: () => {
                showSuccess('Gemeldet, ein Admin schaut es sich an')
                onDone()
              },
              onError: showError,
            },
          )
        }
      >
        Melden
      </Button>
    </Stack>
  )
}

export function PartPage() {
  const id = Number(useParams().id)
  const part = usePart(id)
  const mutations = usePartMutations(id)
  const printList = usePrintListMutations()
  const photos = usePhotoMutations()
  const recipes = useRecipeMutations()
  const log = useLogMutations()
  const setMark = useSetMark()
  const similar = useSimilar(id, 18)
  const navigate = useNavigate()
  const [original, originalPanel] = useDisclosure(false)
  const [zoom, setZoom] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const p = part.data
  if (part.isError) return <Text c="red">{part.error.message}</Text>
  if (!p) return null
  const hasMesh = p.triangles !== null && !p.analysisError

  const openModal = (title: string, render: (close: () => void) => React.ReactNode) => {
    const mid = modals.open({ title, children: render(() => modals.close(mid)) })
  }
  const addPhotos = async (files: File[]) => {
    try {
      for (const f of files) await photos.add.mutateAsync({ fileId: p.id, blob: await shrinkPhoto(f) })
      showSuccess('Foto gespeichert')
    } catch (e) {
      showError(e)
    }
  }

  return (
    <Stack>
      <div>
        <Anchor component={Link} to={`/models/${p.modelId}`} size="sm" c="dimmed">
          ← {p.modelTitle}
        </Anchor>
        <Group gap="xs" align="center">
          <Title order={2}>{p.title}</Title>
          <PartBadges part={p} />
        </Group>
      </div>
      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 7 }}>
          {p.meshUrl && p.meshFormat ? (
            <ModelViewer
              files={[
                {
                  url: p.meshUrl,
                  format: p.meshFormat,
                  name: p.originalName,
                  piecesUrl: p.meshFormat === 'stl' && p.kind === 'mesh' ? `/api/parts/${p.id}/pieces` : undefined,
                },
              ]}
              height="min(62vh, 600px)"
            />
          ) : p.thumbUrl ? (
            <Image src={p.thumbUrl} alt="Vorschau" fit="contain" h={420} bg="#0a0c0f" radius="md" />
          ) : (
            <Card withBorder>
              <Text c="dimmed">
                {p.renderState === 'pending'
                  ? 'Wird gerade ausgewertet …'
                  : p.kind === 'other'
                    ? `Für .${p.format}-Dateien gibt es keine Vorschau. Herunterladen geht trotzdem.`
                    : (p.analysisError ?? 'Keine 3D-Ansicht für diese Datei. Exportieren geht trotzdem.')}
              </Text>
            </Card>
          )}
          {p.sheetUrl && (
            <Image
              src={p.sheetUrl}
              alt="Sechs Ansichten: schräg, vorne, hinten, links, rechts, oben"
              mt="sm"
              radius="md"
              style={{ cursor: 'zoom-in' }}
              onClick={() => setZoom(p.sheetUrl)}
            />
          )}
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Stack>
            <Group gap="xs">
              <Button
                variant={p.inPrintList ? 'light' : 'filled'}
                onClick={() =>
                  (p.inPrintList ? printList.remove : printList.add).mutate([p.id], { onError: showError })
                }
              >
                {p.inPrintList ? 'Aus der Druckliste' : 'Zur Druckliste'}
              </Button>
              <AddToListButton fileIds={[p.id]} />
              <Button component="a" href={p.downloadUrl} variant="default">
                Herunterladen
              </Button>
              {hasMesh && (
                <>
                  <Button variant="default" onClick={() => navigate(`/kitbash?add=${p.id}`)}>
                    Im Kitbash
                  </Button>
                  <Button variant="default" onClick={() => navigate(`/compare?ids=${p.id}`)}>
                    Größe vergleichen
                  </Button>
                </>
              )}
            </Group>
            <Card withBorder>
              <Stack gap="xs">
                <Group justify="space-between">
                  <Text fw={600}>Meine Markierung</Text>
                  <MarkControls part={p} withQty />
                </Group>
                <TextInput
                  placeholder="Eigene Notiz zu diesem Modell"
                  value={note ?? p.mark?.note ?? ''}
                  onChange={(e) => setNote(e.currentTarget.value)}
                  onBlur={() => {
                    if (note !== null && note !== (p.mark?.note ?? '')) setMark.mutate({ part: p, change: { note } })
                    setNote(null)
                  }}
                />
                <Select
                  label="Farbrezept"
                  placeholder="Keins"
                  clearable
                  data={p.recipe.all.map((r) => ({ value: String(r.id), label: r.name }))}
                  value={p.recipe.linked ? String(p.recipe.linked) : null}
                  onChange={(v) => recipes.link.mutate({ fileId: p.id, recipeId: v ? Number(v) : null })}
                />
                {p.recipe.faction.length > 0 && (
                  <Text size="xs" c="dimmed">
                    Für {p.faction}:{' '}
                    {p.recipe.faction.map((r, i) => (
                      <span key={r.id}>
                        {i > 0 && ', '}
                        <Anchor component={Link} to="/recipes" size="xs">
                          {r.name}
                        </Anchor>
                      </span>
                    ))}
                  </Text>
                )}
              </Stack>
            </Card>
            <Card withBorder>
              <Stack gap="xs">
                <Group justify="space-between">
                  <Text fw={600}>Fotos ({p.photos.length})</Text>
                  <FileButton onChange={addPhotos} accept="image/*" multiple>
                    {(props) => (
                      <Button size="xs" variant="default" {...props} loading={photos.add.isPending}>
                        + Foto
                      </Button>
                    )}
                  </FileButton>
                </Group>
                {p.photos.length > 0 && (
                  <SimpleGrid cols={4} spacing={6}>
                    {p.photos.map((ph) => (
                      <div key={ph.id} style={{ position: 'relative' }}>
                        <Image
                          src={ph.url}
                          alt={`Foto von ${ph.owner.displayName}`}
                          h={80}
                          fit="cover"
                          radius="sm"
                          style={{ cursor: 'zoom-in' }}
                          onClick={() => setZoom(ph.url)}
                        />
                        {ph.canDelete && (
                          <ActionIcon
                            size="xs"
                            color="red"
                            pos="absolute"
                            top={2}
                            right={2}
                            aria-label="Foto löschen"
                            onClick={() => photos.remove.mutate(ph.id)}
                          >
                            ×
                          </ActionIcon>
                        )}
                      </div>
                    ))}
                  </SimpleGrid>
                )}
              </Stack>
            </Card>
            <Card withBorder>
              <Stack gap="xs">
                <Group justify="space-between">
                  <Text fw={600}>Druck-Log ({p.log.length})</Text>
                  <Group gap={4}>
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() =>
                        openModal('Druck eintragen', (close) => <LogForm fileIds={[p.id]} onDone={close} />)
                      }
                    >
                      Druck eintragen
                    </Button>
                    <Tooltip label="Fehldruck eintragen und zur Druckliste, um ihn neu zu drucken">
                      <Button
                        size="xs"
                        variant="light"
                        color="red"
                        onClick={async () => {
                          await log.add.mutateAsync({ fileIds: [p.id], result: 'failed' })
                          await printList.add.mutateAsync([p.id])
                          showSuccess('Fehldruck eingetragen, liegt wieder in der Druckliste')
                        }}
                      >
                        Fehlgeschlagen
                      </Button>
                    </Tooltip>
                  </Group>
                </Group>
                {p.log.map((l) => (
                  <Text key={l.id} size="sm">
                    {new Date(l.date).toLocaleDateString('de-DE')} ·{' '}
                    {l.result === 'failed' ? (
                      <Text span c="red" fw={600}>
                        Fehldruck{l.fixed ? ', neu gedruckt' : ''}
                      </Text>
                    ) : (
                      'Gedruckt'
                    )}
                    {[l.resin, l.settings, l.note].filter(Boolean).map((x) => ` · ${x}`)}
                  </Text>
                ))}
              </Stack>
            </Card>
            {p.flag ? (
              <Alert color="red" title="Gemeldet">
                {p.flag.suggestedPart && (
                  <Text size="sm">Vorschlag: {PART_LABELS[p.flag.suggestedPart] ?? p.flag.suggestedPart}</Text>
                )}
                {p.flag.note && <Text size="sm">{p.flag.note}</Text>}
                <Button size="xs" variant="subtle" onClick={() => mutations.unflag.mutate()}>
                  Meldung zurücknehmen
                </Button>
              </Alert>
            ) : null}
            <Group gap="xs">
              {p.canEdit && (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => openModal('Teil bearbeiten', (close) => <EditForm p={p} onDone={close} />)}
                >
                  Bearbeiten
                </Button>
              )}
              {p.canEdit && hasMesh && (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => openModal('Größe festlegen', (close) => <ScaleForm p={p} onDone={close} />)}
                >
                  Größe festlegen
                </Button>
              )}
              {!p.flag && (
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  onClick={() => openModal('Etwas stimmt nicht?', (close) => <FlagForm p={p} onDone={close} />)}
                >
                  ⚑ Label falsch?
                </Button>
              )}
              {p.canEdit && p.renderState === 'error' && (
                <Button size="xs" variant="subtle" onClick={() => mutations.reprocess.mutate()}>
                  Erneut auswerten
                </Button>
              )}
            </Group>
            <StatsTable p={p} />
            <Anchor size="sm" onClick={originalPanel.toggle}>
              Originaler Dateiname
            </Anchor>
            <Collapse expanded={original}>
              <Text size="sm" c="dimmed">
                {p.originalName}
              </Text>
            </Collapse>
            {p.sameFile.length > 0 && (
              <Card withBorder>
                <Text fw={600} size="sm" mb={4}>
                  Dieselbe Datei an {p.sameFile.length} anderen Stellen
                </Text>
                {p.sameFile.map((s) => (
                  <Text key={s.id} size="sm">
                    <Anchor component={Link} to={`/parts/${s.id}`}>
                      {s.modelTitle}: {s.originalName}
                    </Anchor>
                  </Text>
                ))}
              </Card>
            )}
            {p.sameName.length > 0 && (
              <Card withBorder>
                <Text fw={600} size="sm" mb={4}>
                  Gleicher Name, aber anderes Modell ({p.sameName.length})
                </Text>
                {p.sameName.map((s) => (
                  <Text key={s.id} size="sm">
                    <Anchor component={Link} to={`/parts/${s.id}`}>
                      {s.modelTitle}
                    </Anchor>
                  </Text>
                ))}
              </Card>
            )}
          </Stack>
        </Grid.Col>
      </Grid>
      {p.versions.length > 0 && (
        <>
          <Title order={4}>Andere Fassungen dieses Modells ({p.versions.length})</Title>
          <SimpleGrid cols={{ base: 2, sm: 3, md: 5, lg: 6 }}>
            {p.versions.map((v) => (
              <PartCard key={v.id} part={v} showKit={false} />
            ))}
          </SimpleGrid>
        </>
      )}
      {(similar.data?.length ?? 0) > 0 && (
        <>
          <Title order={4}>Mehr wie dieses</Title>
          <SimpleGrid cols={{ base: 2, sm: 3, md: 5, lg: 6 }}>
            {similar.data?.map((s) => (
              <PartCard key={s.id} part={s} />
            ))}
          </SimpleGrid>
        </>
      )}
      <Modal opened={zoom !== null} onClose={() => setZoom(null)} size="80rem">
        {zoom && <Image src={zoom} alt="" fit="contain" mah="82vh" />}
      </Modal>
    </Stack>
  )
}
