import type { ModelFile, PartSummary } from '@3dino/shared'
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Image,
  Menu,
  Modal,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { modals } from '@mantine/modals'
import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { upload } from '../api/client.ts'
import { useModel, useModelMutations } from '../api/queries.ts'
import { usePrintListMutations } from '../api/werkstatt.ts'
import { AddToListButton } from '../components/catalog/AddToListButton.tsx'
import { PartCard } from '../components/catalog/PartCard.tsx'
import { ModelEditModal } from '../components/ModelEditModal.tsx'
import { TagsLine } from '../components/TagsLine.tsx'
import { formatBytes, formatDate, formatSize } from '../lib/format.ts'
import { showError, showSuccess } from '../lib/notify.ts'

const FIGURES = new Set(['Full model', 'Torso'])

/** Teile nach Ordner im Kit gruppieren (wie in der Desktop-App) */
function groupByDir(files: PartSummary[]) {
  const groups = new Map<string, PartSummary[]>()
  for (const f of files) groups.set(f.dir, [...(groups.get(f.dir) ?? []), f])
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))
}

function FilesTable({
  files,
  canEdit,
  onDelete,
}: {
  files: ModelFile[]
  canEdit: boolean
  onDelete: (f: ModelFile) => void
}) {
  return (
    <Table.ScrollContainer minWidth={600}>
      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Datei</Table.Th>
            <Table.Th>Maße</Table.Th>
            <Table.Th>Größe</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {files.map((f) => (
            <Table.Tr key={f.id}>
              <Table.Td>
                <Text size="sm" component={Link} to={`/parts/${f.id}`}>
                  {f.originalName}
                </Text>
                {f.analysisError && (
                  <Text size="xs" c="red">
                    {f.analysisError}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>
                <Text size="sm">{f.kind === 'image' ? 'Bild' : formatSize(f.size)}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="sm">{formatBytes(f.sizeBytes)}</Text>
              </Table.Td>
              <Table.Td>
                <Group gap={4} wrap="nowrap" justify="flex-end">
                  <Tooltip label="Herunterladen">
                    <ActionIcon
                      component="a"
                      href={f.downloadUrl}
                      variant="default"
                      aria-label={`${f.originalName} herunterladen`}
                    >
                      ↓
                    </ActionIcon>
                  </Tooltip>
                  {canEdit && (
                    <Tooltip label="Datei löschen">
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        onClick={() => onDelete(f)}
                        aria-label={`${f.originalName} löschen`}
                      >
                        ✕
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Table.ScrollContainer>
  )
}

export function ModelDetailPage() {
  const id = Number(useParams().id)
  const model = useModel(id)
  const mutations = useModelMutations(id)
  const printList = usePrintListMutations()
  const navigate = useNavigate()
  const [editOpen, edit] = useDisclosure()
  const [filesOpen, filesPanel] = useDisclosure()
  const [preview, setPreview] = useState<number | null>(null)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const addInput = useRef<HTMLInputElement>(null)
  const thumbInput = useRef<HTMLInputElement>(null)

  const m = model.data
  if (model.isError) return <Text c="red">{model.error.message}</Text>
  if (!m) return null

  const parts = m.files.filter((f) => f.kind !== 'image')
  const images = m.files.filter((f) => f.kind === 'image')
  const printable = parts.filter((p) => !p.tags?.includes('do not print') && !p.isCopy)
  const figures = parts.filter((p) => p.part && FIGURES.has(p.part) && p.size)

  const confirmDelete = () =>
    modals.openConfirmModal({
      title: 'Kit löschen?',
      children: (
        <Text size="sm">„{m.title}“ mit allen Dateien wird gelöscht. Das lässt sich nicht rückgängig machen.</Text>
      ),
      labels: { confirm: 'Löschen', cancel: 'Abbrechen' },
      confirmProps: { color: 'red' },
      onConfirm: () => mutations.remove.mutate(undefined, { onSuccess: () => navigate('/models'), onError: showError }),
    })
  const confirmDeleteFile = (file: ModelFile) =>
    modals.openConfirmModal({
      title: 'Datei löschen?',
      children: <Text size="sm">{file.originalName}</Text>,
      labels: { confirm: 'Löschen', cancel: 'Abbrechen' },
      confirmProps: { color: 'red' },
      onConfirm: () => mutations.removeFile.mutate(file.id, { onError: showError }),
    })

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return
    const form = new FormData()
    for (const f of files) form.append('files', f, f.name)
    try {
      setUploadProgress(0)
      const res = await upload<{ warnings: string[] }>(`/api/models/${id}/files`, form, setUploadProgress)
      if (res.warnings.length) showError(new Error(res.warnings.join('; ')))
      mutations.refresh()
    } catch (error) {
      showError(error)
    } finally {
      setUploadProgress(null)
    }
  }

  const meta = [m.faction, m.category, m.scale, m.unit, m.utype, m.era, m.armour].filter(Boolean)

  return (
    <Stack>
      <Group justify="space-between" align="end">
        <div>
          <Anchor component={Link} to="/models" size="sm" c="dimmed">
            ← Stöbern
          </Anchor>
          <Title order={2}>{m.title}</Title>
          <Text c="dimmed">
            {meta.join(' · ') || 'Ohne Fraktion und Kategorie'} · {m.folder ?? 'Hochgeladen'}
            {m.source ? ` (${m.source})` : ''} · von {m.owner.displayName} am {formatDate(m.createdAt)}
          </Text>
        </div>
        <Group>
          <Button component={Link} to={`/models/${id}/3d`} variant="light">
            Ganzes Kit in 3D
          </Button>
          <Button
            variant="default"
            disabled={!printable.length}
            onClick={() =>
              printList.add.mutate(
                printable.map((p) => p.id),
                { onSuccess: (r) => showSuccess(`${r.added} Teile zur Druckliste`), onError: showError },
              )
            }
          >
            Alle zur Druckliste
          </Button>
          <Menu position="bottom-end">
            <Menu.Target>
              <Button variant="default">Mehr …</Button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item component={Link} to={`/squad?models=${id}`}>
                Squad aus diesem Kit bauen
              </Menu.Item>
              <Menu.Item
                component={Link}
                to={`/compare?ids=${figures.map((f) => f.id).join(',')}`}
                disabled={!figures.length}
              >
                Größe vergleichen
              </Menu.Item>
              <Menu.Item onClick={filesPanel.open}>Alle Dateien (Tabelle)</Menu.Item>
              {m.canEdit && (
                <>
                  <Menu.Divider />
                  <Menu.Item onClick={edit.open}>Bearbeiten</Menu.Item>
                  <Menu.Item onClick={() => addInput.current?.click()}>Dateien hinzufügen</Menu.Item>
                  <Menu.Item onClick={() => thumbInput.current?.click()}>Eigenes Titelbild hochladen</Menu.Item>
                  {m.previewUrl?.includes('/thumbnail') && (
                    <Menu.Item
                      onClick={() =>
                        mutations.removeThumbnail.mutate(undefined, {
                          onSuccess: () => showSuccess('Titelbild entfernt'),
                        })
                      }
                    >
                      Eigenes Titelbild entfernen
                    </Menu.Item>
                  )}
                  <Menu.Item color="red" onClick={confirmDelete}>
                    Kit löschen
                  </Menu.Item>
                </>
              )}
            </Menu.Dropdown>
          </Menu>
        </Group>
      </Group>
      <input
        ref={addInput}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles(e.currentTarget.files)
          e.currentTarget.value = ''
        }}
      />
      <input
        ref={thumbInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          if (f)
            mutations.setThumbnail.mutate(f, {
              onSuccess: () => showSuccess('Titelbild gespeichert'),
              onError: showError,
            })
          e.currentTarget.value = ''
        }}
      />
      {uploadProgress !== null && <Badge variant="light">Hochladen: {Math.round(uploadProgress * 100)} %</Badge>}

      {(m.description || m.tags.length > 0) && (
        <Card withBorder>
          <Stack gap="xs">
            {m.description && <Text style={{ whiteSpace: 'pre-wrap' }}>{m.description}</Text>}
            <TagsLine tags={m.tags} />
          </Stack>
        </Card>
      )}
      {m.pendingCount > 0 && (
        <Alert color="blue" title="Wird ausgewertet">
          {m.pendingCount} Dateien bekommen gerade Maße und Vorschaubilder. Die Seite aktualisiert sich von selbst.
        </Alert>
      )}
      {m.gaps.length > 0 && (
        <Alert color="yellow" title="Vielleicht fehlt etwas in diesem Kit">
          <Stack gap={2}>
            {m.gaps.map((g) => (
              <Text key={g} size="sm">
                {g}
              </Text>
            ))}
          </Stack>
        </Alert>
      )}
      {m.copies.length > 0 && (
        <Alert color="gray" title="Genau dieselben Dateien gibt es noch einmal">
          {m.copies.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ', '}
              <Anchor component={Link} to={`/models/${c.id}`}>
                {c.title}
              </Anchor>
            </span>
          ))}
        </Alert>
      )}

      {images.length > 0 && (
        <Group gap="xs">
          {images.map((f) => (
            <Image
              key={f.id}
              src={`/api/files/${f.id}`}
              alt={f.originalName}
              radius="sm"
              h={110}
              w={110}
              fit="cover"
              style={{ cursor: 'zoom-in' }}
              onClick={() => setPreview(f.id)}
            />
          ))}
        </Group>
      )}

      <Group justify="space-between">
        <Text c="dimmed" size="sm">
          {parts.length} Teile
          {m.totalVolumeMl ? ` · ca. ${m.totalVolumeMl.toLocaleString('de-DE')} ml Harz` : ''} ·{' '}
          {formatBytes(m.sizeBytes)}
          {m.printedCount ? ` · ${m.printedCount} davon gedruckt` : ''}
        </Text>
        {selected.size > 0 && (
          <Group gap="xs">
            <Button size="xs" onClick={() => printList.add.mutate([...selected], { onError: showError })}>
              {selected.size} zur Druckliste
            </Button>
            <AddToListButton fileIds={[...selected]} size="xs" />
            <Button size="xs" variant="default" onClick={() => navigate(`/compare?ids=${[...selected].join(',')}`)}>
              Vergleichen
            </Button>
            <Button size="xs" variant="subtle" onClick={() => setSelected(new Set())}>
              Auswahl aufheben
            </Button>
          </Group>
        )}
      </Group>
      {groupByDir(parts).map(([dir, list]) => (
        <Stack key={dir || '-'} gap="xs">
          {dir && (
            <Title order={5} c="dimmed">
              {dir}
            </Title>
          )}
          <SimpleGrid cols={{ base: 2, sm: 3, md: 4, lg: 6 }}>
            {list.map((p) => (
              <PartCard
                key={p.id}
                part={p}
                showKit={false}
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
        </Stack>
      ))}

      {m.canEdit && editOpen && <ModelEditModal model={m} opened={editOpen} onClose={edit.close} />}
      <Modal opened={filesOpen} onClose={filesPanel.close} title="Alle Dateien" size="xl">
        <FilesTable files={m.files} canEdit={m.canEdit} onDelete={confirmDeleteFile} />
      </Modal>
      <Modal opened={preview !== null} onClose={() => setPreview(null)} size="xl" withCloseButton>
        {preview !== null && <Image src={`/api/files/${preview}`} alt="" fit="contain" mah="78vh" />}
      </Modal>
    </Stack>
  )
}
