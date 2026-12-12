import { MODEL_UPLOAD_EXTENSIONS, modelMetaSchema, titleFromFilename } from '@3dino/shared'
import {
  Autocomplete,
  Button,
  CloseButton,
  Group,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core'
import { Dropzone } from '@mantine/dropzone'
import { useForm } from '@mantine/form'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { upload } from '../api/client.ts'
import { useModelFacets } from '../api/queries.ts'
import { formatBytes } from '../lib/format.ts'
import { zodValidate } from '../lib/forms.ts'
import { showError } from '../lib/notify.ts'
import { MODEL_CATEGORIES, SCALES, suggestions } from '../lib/suggestions.ts'

const ACCEPT = MODEL_UPLOAD_EXTENSIONS.map((e) => `.${e}`)

export function ModelUploadPage() {
  const [files, setFiles] = useState<{ id: string; file: File }[]>([])
  const [progress, setProgress] = useState<number | null>(null)
  const [titleTouched, setTitleTouched] = useState(false)
  const facets = useModelFacets().data
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const form = useForm({
    initialValues: { title: '', description: '', faction: '', category: '', scale: '', tags: '' },
    validate: zodValidate(modelMetaSchema),
  })

  const addFiles = (added: File[]) => {
    const next = [...files, ...added.map((file) => ({ id: crypto.randomUUID(), file }))]
    setFiles(next)
    // Titel aus dem ersten Dateinamen vorschlagen, solange niemand selbst einen eingetragen hat
    if (!titleTouched && next[0]) form.setFieldValue('title', titleFromFilename(next[0].file.name))
  }

  const submit = form.onSubmit(async (values) => {
    if (!files.length) return showError(new Error('Bitte mindestens eine Datei auswählen.'))
    const data = new FormData()
    for (const [k, v] of Object.entries(values)) data.append(k, v)
    for (const { file } of files) data.append('files', file, file.name)
    try {
      setProgress(0)
      const res = await upload<{ id: number; warnings: string[] }>('/api/models', data, setProgress)
      if (res.warnings.length) showError(new Error(`Gespeichert, aber nicht alles lesbar: ${res.warnings.join('; ')}`))
      await queryClient.invalidateQueries({ queryKey: ['models'] })
      await queryClient.invalidateQueries({ queryKey: ['facets'] })
      navigate(`/models/${res.id}`)
    } catch (error) {
      showError(error)
      setProgress(null)
    }
  })

  return (
    <Stack maw={860}>
      <div>
        <Title order={2}>Modell hochladen</Title>
        <Text c="dimmed">
          STL, OBJ, 3MF, Slicer-Dateien (Lychee, Chitubox, CTB), Blender, Bilder oder ein Archiv (ZIP, RAR, 7z) mit
          allem. Mehrere Dateien werden Teile desselben Kits. Teiletyp, Supports und Vorschaubilder erkennt der Server
          danach von selbst.
        </Text>
      </div>
      <Paper withBorder p="md">
        <form onSubmit={submit}>
          <Stack>
            <Dropzone
              onDrop={addFiles}
              onReject={(rejected) =>
                showError(new Error(`Nicht unterstützt: ${rejected.map((r) => r.file.name).join(', ')}`))
              }
              accept={{ 'application/octet-stream': ACCEPT }}
              validator={(file) =>
                ACCEPT.some((ext) => file.name.toLowerCase().endsWith(ext))
                  ? null
                  : { code: 'file-invalid-type', message: 'Dateityp nicht erlaubt' }
              }
            >
              <Stack align="center" gap={4} py="lg">
                <Text fw={600}>Dateien hierher ziehen oder klicken</Text>
                <Text size="sm" c="dimmed">
                  {ACCEPT.join(' ')}
                </Text>
              </Stack>
            </Dropzone>
            {files.map(({ id, file }) => (
              <Group key={id} justify="space-between" wrap="nowrap">
                <Text size="sm" truncate>
                  {file.name}{' '}
                  <Text span c="dimmed" size="xs">
                    {formatBytes(file.size)}
                  </Text>
                </Text>
                <CloseButton aria-label="Entfernen" onClick={() => setFiles(files.filter((f) => f.id !== id))} />
              </Group>
            ))}
            <TextInput
              label="Titel"
              required
              {...form.getInputProps('title')}
              onChange={(e) => {
                setTitleTouched(true)
                form.setFieldValue('title', e.currentTarget.value)
              }}
            />
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Autocomplete label="Fraktion" data={suggestions('faction', facets)} {...form.getInputProps('faction')} />
              <Autocomplete
                label="Kategorie"
                data={suggestions('category', facets, MODEL_CATEGORIES)}
                {...form.getInputProps('category')}
              />
              <Autocomplete label="Maßstab" data={SCALES} {...form.getInputProps('scale')} />
            </SimpleGrid>
            <TextInput
              label="Tags (mit Komma getrennt)"
              placeholder="z. B. vorgestützt, Proxy, Umbau"
              {...form.getInputProps('tags')}
            />
            <Textarea
              label="Beschreibung"
              autosize
              minRows={3}
              placeholder="Herkunft, Druckeinstellungen, Hinweise …"
              {...form.getInputProps('description')}
            />
            {progress !== null && (
              <Stack gap={4}>
                <Progress value={progress * 100} animated={progress >= 1} />
                <Text size="xs" c="dimmed">
                  {progress < 1 ? `Hochladen … ${Math.round(progress * 100)} %` : 'Wird verarbeitet …'}
                </Text>
              </Stack>
            )}
            <Group>
              <Button type="submit" loading={progress !== null}>
                Hochladen
              </Button>
            </Group>
          </Stack>
        </form>
      </Paper>
    </Stack>
  )
}
