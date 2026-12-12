import type { ModelFile } from '@3dino/shared'
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  Grid,
  Group,
  Image,
  Modal,
  SimpleGrid,
  Stack,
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
import { ModelEditModal } from '../components/ModelEditModal.tsx'
import { ModelViewer, type ModelViewerHandle } from '../components/ModelViewer.tsx'
import { TagsLine } from '../components/TagsLine.tsx'
import { formatBytes, formatDate, formatSize } from '../lib/format.ts'
import { showError, showSuccess } from '../lib/notify.ts'

// Wie viel "Alle Teile" höchstens auf einmal lädt, sonst wird der Browser zu langsam
const ALL_MAX_PARTS = 12
const ALL_MAX_BYTES = 150e6

function FileRow({ file, canEdit, onDelete }: { file: ModelFile; canEdit: boolean; onDelete: () => void }) {
  const info =
    file.kind === 'image'
      ? 'Bild'
      : file.analysisError
        ? null
        : [
            formatSize(file.size),
            file.triangles ? `${file.triangles.toLocaleString('de-DE')} Dreiecke` : '',
            file.volumeMm3 ? `${(file.volumeMm3 / 1000).toFixed(1)} ml` : '',
          ]
            .filter(Boolean)
            .join(' · ')
  return (
    <Card withBorder padding="xs">
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Text size="sm" truncate title={file.originalName}>
            {file.originalName}
          </Text>
          <Text size="xs" c="dimmed">
            {info ?? (
              <Text span c="red" size="xs">
                {file.analysisError}
              </Text>
            )}{' '}
            · {formatBytes(file.sizeBytes)}
          </Text>
        </Stack>
        <Group gap={4} wrap="nowrap">
          <Tooltip label="Herunterladen">
            <ActionIcon
              component="a"
              href={`/api/files/${file.id}?download=1`}
              variant="default"
              aria-label="Herunterladen"
            >
              ↓
            </ActionIcon>
          </Tooltip>
          {canEdit && (
            <Tooltip label="Datei löschen">
              <ActionIcon variant="subtle" color="red" onClick={onDelete} aria-label="Datei löschen">
                ✕
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Group>
    </Card>
  )
}

export function ModelDetailPage() {
  const id = Number(useParams().id)
  const model = useModel(id)
  const mutations = useModelMutations(id)
  const navigate = useNavigate()
  const viewer = useRef<ModelViewerHandle>(null)
  const [editOpen, edit] = useDisclosure()
  const [preview, setPreview] = useState<number | null>(null)
  const [part, setPart] = useState<'all' | number>('all')
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const autoThumbDone = useRef(false)
  const addInput = useRef<HTMLInputElement>(null)

  const m = model.data
  const meshes = m?.files.filter((f) => f.kind === 'mesh' && !f.analysisError?.startsWith('Keine gültige')) ?? []
  const images = m?.files.filter((f) => f.kind === 'image') ?? []
  const allOk = meshes.length <= ALL_MAX_PARTS && meshes.reduce((s, f) => s + f.sizeBytes, 0) <= ALL_MAX_BYTES
  const shown = part === 'all' ? (allOk ? meshes : meshes.slice(0, 1)) : meshes.filter((f) => f.id === part)
  const viewerFiles = shown.map((f) => ({ url: `/api/files/${f.id}`, format: f.format, name: f.originalName }))

  // Noch kein Vorschaubild? Dann das erste Bild aus der 3D-Ansicht nehmen, sobald sie fertig geladen ist.
  const autoThumbnail = async () => {
    if (!m?.canEdit || m.previewUrl || autoThumbDone.current) return
    autoThumbDone.current = true
    const blob = await viewer.current?.capture()
    if (blob) mutations.setThumbnail.mutate(blob, { onSuccess: () => showSuccess('Vorschaubild erstellt') })
  }

  if (model.isError) return <Text c="red">{model.error.message}</Text>
  if (!m) return null

  const confirmDelete = () =>
    modals.openConfirmModal({
      title: 'Modell löschen?',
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

  const saveThumbnail = async () => {
    const blob = await viewer.current?.capture()
    if (!blob) return showError(new Error('Die 3D-Ansicht ist noch nicht bereit.'))
    mutations.setThumbnail.mutate(blob, {
      onSuccess: () => showSuccess('Vorschaubild gespeichert'),
      onError: showError,
    })
  }

  return (
    <Stack>
      <Group justify="space-between" align="end">
        <div>
          <Anchor component={Link} to="/models" size="sm" c="dimmed">
            ← Alle Modelle
          </Anchor>
          <Title order={2}>{m.title}</Title>
          <Text c="dimmed">
            {[m.faction, m.category, m.scale].filter(Boolean).join(' · ') || 'Ohne Fraktion und Kategorie'} ·
            hochgeladen von {m.owner.displayName} am {formatDate(m.createdAt)}
          </Text>
        </div>
        {m.canEdit && (
          <Group>
            <Button variant="default" onClick={edit.open}>
              Bearbeiten
            </Button>
            <Button variant="light" color="red" onClick={confirmDelete}>
              Löschen
            </Button>
          </Group>
        )}
      </Group>

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 8 }}>
          {meshes.length ? (
            <ModelViewer ref={viewer} files={viewerFiles} height="min(68vh, 640px)" onReady={autoThumbnail} />
          ) : (
            <Card withBorder>
              <Text c="dimmed">Dieses Modell hat keine 3D-Datei, die sich anzeigen lässt.</Text>
            </Card>
          )}
          {meshes.length > 1 && (
            <Group gap={6} mt="sm">
              <Button size="xs" variant={part === 'all' ? 'light' : 'default'} onClick={() => setPart('all')}>
                {allOk ? 'Alle Teile' : 'Erstes Teil (zu viele für alle)'}
              </Button>
              {meshes.map((f) => (
                <Button
                  key={f.id}
                  size="xs"
                  variant={part === f.id ? 'light' : 'default'}
                  onClick={() => setPart(f.id)}
                  title={f.originalName}
                >
                  {f.originalName.split('/').pop()}
                </Button>
              ))}
            </Group>
          )}
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 4 }}>
          <Stack>
            {(m.description || m.tags.length > 0) && (
              <Card withBorder>
                <Stack gap="xs">
                  {m.description && <Text style={{ whiteSpace: 'pre-wrap' }}>{m.description}</Text>}
                  <TagsLine tags={m.tags} />
                </Stack>
              </Card>
            )}
            <Card withBorder>
              <Stack gap="xs">
                <Group justify="space-between">
                  <Title order={4}>Dateien</Title>
                  <Text size="sm" c="dimmed">
                    {meshes.length} {meshes.length === 1 ? 'Teil' : 'Teile'}
                    {m.totalVolumeMl ? ` · ca. ${m.totalVolumeMl.toLocaleString('de-DE')} ml Harz` : ''}
                  </Text>
                </Group>
                {m.files.map((f) => (
                  <FileRow key={f.id} file={f} canEdit={m.canEdit} onDelete={() => confirmDeleteFile(f)} />
                ))}
                {m.canEdit && (
                  <>
                    <input
                      ref={addInput}
                      type="file"
                      multiple
                      hidden
                      accept=".stl,.obj,.3mf,.zip,.png,.jpg,.jpeg,.webp"
                      onChange={(e) => {
                        addFiles(e.currentTarget.files)
                        e.currentTarget.value = ''
                      }}
                    />
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => addInput.current?.click()}
                      loading={uploadProgress !== null}
                    >
                      + Dateien hinzufügen
                    </Button>
                    {uploadProgress !== null && <Badge variant="light">{Math.round(uploadProgress * 100)} %</Badge>}
                  </>
                )}
              </Stack>
            </Card>
            {images.length > 0 && (
              <Card withBorder>
                <Title order={4} mb="xs">
                  Bilder
                </Title>
                <SimpleGrid cols={3} spacing="xs">
                  {images.map((f) => (
                    <Image
                      key={f.id}
                      src={`/api/files/${f.id}`}
                      alt={f.originalName}
                      radius="sm"
                      h={90}
                      fit="cover"
                      style={{ cursor: 'zoom-in' }}
                      onClick={() => setPreview(f.id)}
                    />
                  ))}
                </SimpleGrid>
              </Card>
            )}
            {m.canEdit && meshes.length > 0 && (
              <Card withBorder>
                <Stack gap="xs">
                  <Title order={4}>Vorschaubild</Title>
                  <Text size="sm" c="dimmed">
                    Dreh das Modell in eine gute Ansicht und speichere sie als Bild für die Übersicht.
                  </Text>
                  <Button variant="light" onClick={saveThumbnail} loading={mutations.setThumbnail.isPending}>
                    Aktuelle Ansicht als Vorschaubild
                  </Button>
                </Stack>
              </Card>
            )}
          </Stack>
        </Grid.Col>
      </Grid>
      {m.canEdit && editOpen && <ModelEditModal model={m} opened={editOpen} onClose={edit.close} />}
      <Modal opened={preview !== null} onClose={() => setPreview(null)} size="xl" withCloseButton>
        {preview !== null && <Image src={`/api/files/${preview}`} alt="" fit="contain" mah="78vh" />}
      </Modal>
    </Stack>
  )
}
