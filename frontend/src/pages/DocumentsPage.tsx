import type { DocumentItem } from '@3dino/shared'
import { documentUpdateSchema } from '@3dino/shared'
import {
  Accordion,
  ActionIcon,
  Autocomplete,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Paper,
  Progress,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from '@mantine/core'
import { Dropzone } from '@mantine/dropzone'
import { useForm } from '@mantine/form'
import { modals } from '@mantine/modals'
import { useMemo, useState } from 'react'
import { upload } from '../api/client.ts'
import { useDocumentMutations, useDocuments } from '../api/queries.ts'
import { formatBytes, formatDate } from '../lib/format.ts'
import { zodValidate } from '../lib/forms.ts'
import { showError, showSuccess } from '../lib/notify.ts'

const ACCEPT = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md']
const NO_FOLDER = 'Ohne Ordner'

function UploadBox({ folders, onDone }: { folders: string[]; onDone: () => void }) {
  const [folder, setFolder] = useState('')
  const [progress, setProgress] = useState<number | null>(null)

  const send = async (files: File[]) => {
    const form = new FormData()
    form.append('folder', folder)
    for (const f of files) form.append('file', f, f.name)
    try {
      setProgress(0)
      const res = await upload<{ documents: DocumentItem[] }>('/api/documents', form, setProgress)
      showSuccess(`${res.documents.length} ${res.documents.length === 1 ? 'Dokument' : 'Dokumente'} hochgeladen`)
      onDone()
    } catch (error) {
      showError(error)
    } finally {
      setProgress(null)
    }
  }

  return (
    <Paper withBorder p="md">
      <Stack>
        <Autocomplete
          label="Ordner"
          description="z. B. Regeln oder Fraktionen/Night Lords (Unterordner mit /)"
          data={folders}
          value={folder}
          onChange={setFolder}
        />
        <Dropzone
          onDrop={send}
          loading={progress !== null}
          accept={{ 'application/octet-stream': ACCEPT }}
          validator={(file) =>
            ACCEPT.some((ext) => file.name.toLowerCase().endsWith(ext))
              ? null
              : { code: 'file-invalid-type', message: 'Dateityp nicht erlaubt' }
          }
          onReject={(r) => showError(new Error(`Nicht erlaubt: ${r.map((x) => x.file.name).join(', ')}`))}
        >
          <Stack align="center" gap={4} py="md">
            <Text fw={600}>PDFs oder Bilder hierher ziehen oder klicken</Text>
            <Text size="sm" c="dimmed">
              {ACCEPT.join(' ')}
            </Text>
          </Stack>
        </Dropzone>
        {progress !== null && <Progress value={progress * 100} animated={progress >= 1} />}
      </Stack>
    </Paper>
  )
}

function EditModal({ doc, folders, onClose }: { doc: DocumentItem; folders: string[]; onClose: () => void }) {
  const { update } = useDocumentMutations()
  const form = useForm({
    initialValues: { title: doc.title, folder: doc.folder, description: doc.description ?? '' },
    validate: zodValidate(documentUpdateSchema),
  })
  return (
    <Modal opened onClose={onClose} title="Dokument bearbeiten">
      <form
        onSubmit={form.onSubmit((values) =>
          update.mutate(
            { id: doc.id, ...values },
            {
              onSuccess: () => {
                showSuccess('Gespeichert')
                onClose()
              },
              onError: showError,
            },
          ),
        )}
      >
        <Stack>
          <TextInput label="Titel" required {...form.getInputProps('title')} />
          <Autocomplete label="Ordner" data={folders} {...form.getInputProps('folder')} />
          <Textarea label="Beschreibung" autosize minRows={2} {...form.getInputProps('description')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" loading={update.isPending}>
              Speichern
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

export function DocumentsPage() {
  const documents = useDocuments()
  const { remove, refresh } = useDocumentMutations()
  const [search, setSearch] = useState('')
  const [viewing, setViewing] = useState<DocumentItem | null>(null)
  const [editing, setEditing] = useState<DocumentItem | null>(null)
  const [showUpload, setShowUpload] = useState(false)

  const all = documents.data ?? []
  const folders = useMemo(
    () => [...new Set(all.map((d) => d.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')),
    [all],
  )
  const q = search.trim().toLowerCase()
  const visible = all.filter(
    (d) => !q || [d.title, d.folder, d.originalName, d.description ?? ''].some((v) => v.toLowerCase().includes(q)),
  )
  const groups = new Map<string, DocumentItem[]>()
  for (const d of visible) groups.set(d.folder || NO_FOLDER, [...(groups.get(d.folder || NO_FOLDER) ?? []), d])

  const confirmDelete = (doc: DocumentItem) =>
    modals.openConfirmModal({
      title: 'Dokument löschen?',
      children: <Text size="sm">„{doc.title}“ wird gelöscht.</Text>,
      labels: { confirm: 'Löschen', cancel: 'Abbrechen' },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(doc.id, { onError: showError }),
    })

  return (
    <Stack>
      <Group justify="space-between" align="end">
        <div>
          <Title order={2}>Dokumente</Title>
          <Text c="dimmed">
            {all.length} Dokumente in {folders.length} Ordnern
          </Text>
        </div>
        <Button onClick={() => setShowUpload((s) => !s)}>{showUpload ? 'Hochladen schließen' : '+ Hochladen'}</Button>
      </Group>
      {showUpload && (
        <UploadBox
          folders={folders}
          onDone={() => {
            refresh()
            setShowUpload(false)
          }}
        />
      )}
      <TextInput
        placeholder="Suchen in Titel, Ordner, Dateiname …"
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
        aria-label="Suchen"
      />
      {documents.data && visible.length === 0 && (
        <Text c="dimmed" ta="center" py="xl">
          {all.length ? 'Nichts gefunden.' : 'Noch keine Dokumente. Lade Regelwerke, Statsheets und Co. hoch.'}
        </Text>
      )}
      <Accordion multiple defaultValue={[]} variant="separated" key={q ? 'search' : 'all'}>
        {[...groups.entries()].map(([folder, docs]) => (
          <Accordion.Item key={folder} value={folder}>
            <Accordion.Control>
              <Group gap="xs">
                <Text fw={600}>{folder}</Text>
                <Badge variant="light">{docs.length}</Badge>
              </Group>
            </Accordion.Control>
            <Accordion.Panel>
              <Stack gap={6}>
                {docs.map((d) => (
                  <Group key={d.id} justify="space-between" wrap="nowrap">
                    <Box style={{ minWidth: 0, cursor: 'pointer' }} onClick={() => setViewing(d)}>
                      <Text truncate fw={500}>
                        {d.title}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {d.originalName} · {formatBytes(d.sizeBytes)} · {d.uploadedBy.displayName},{' '}
                        {formatDate(d.createdAt)}
                        {d.description ? ` · ${d.description}` : ''}
                      </Text>
                    </Box>
                    <Group gap={4} wrap="nowrap">
                      <Button size="xs" variant="light" onClick={() => setViewing(d)}>
                        Ansehen
                      </Button>
                      <Tooltip label="Herunterladen">
                        <ActionIcon
                          component="a"
                          href={`/api/documents/${d.id}/download`}
                          variant="default"
                          aria-label="Herunterladen"
                        >
                          ↓
                        </ActionIcon>
                      </Tooltip>
                      {d.canEdit && (
                        <>
                          <Button size="xs" variant="default" onClick={() => setEditing(d)}>
                            Bearbeiten
                          </Button>
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            onClick={() => confirmDelete(d)}
                            aria-label="Löschen"
                          >
                            ✕
                          </ActionIcon>
                        </>
                      )}
                    </Group>
                  </Group>
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
      <Modal
        opened={viewing !== null}
        onClose={() => setViewing(null)}
        size="90%"
        title={viewing?.title}
        styles={{ body: { padding: 0 } }}
      >
        {viewing &&
          (viewing.contentType.startsWith('image/') ? (
            <img
              src={`/api/documents/${viewing.id}/file`}
              alt={viewing.title}
              style={{ maxWidth: '100%', display: 'block', margin: 'auto' }}
            />
          ) : (
            <iframe
              src={`/api/documents/${viewing.id}/file`}
              title={viewing.title}
              style={{ width: '100%', height: '80vh', border: 0 }}
            />
          ))}
      </Modal>
      {editing && <EditModal doc={editing} folders={folders} onClose={() => setEditing(null)} />}
    </Stack>
  )
}
