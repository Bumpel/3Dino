import type { ImportResult } from '@3dino/shared'
import { Alert, Button, Checkbox, FileInput, Group, List, Modal, ScrollArea, Stack, Text } from '@mantine/core'
import { useState } from 'react'
import { useWishMutations } from '../api/queries.ts'
import { showError } from '../lib/notify.ts'

export function WishImportModal({ onClose }: { onClose: () => void }) {
  const { importItems } = useWishMutations()
  const [file, setFile] = useState<File | null>(null)
  const [replace, setReplace] = useState(false)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async () => {
    if (!file) return
    setError(null)
    let data: unknown
    try {
      data = JSON.parse(await file.text())
    } catch {
      setError('Die Datei ist kein gültiges JSON.')
      return
    }
    const items = Array.isArray(data) ? data : (data as { items?: unknown })?.items
    if (!Array.isArray(items)) {
      setError('Die Datei enthält keine Liste von Einträgen.')
      return
    }
    importItems.mutate({ items, replace }, { onSuccess: setResult, onError: showError })
  }

  return (
    <Modal opened onClose={onClose} title="Wunschliste importieren" size="lg">
      <Stack>
        <Text size="sm" c="dimmed">
          JSON-Datei im Format der bisherigen <code>wunschliste.json</code> oder ein Export von hier. Einträge mit
          gleicher <code>id</code> werden aktualisiert statt doppelt angelegt.
        </Text>
        <FileInput
          label="Datei"
          placeholder="wunschliste.json auswählen"
          accept=".json,application/json"
          value={file}
          onChange={setFile}
          clearable
        />
        <Checkbox
          label="Meine bisherige Liste vorher leeren"
          checked={replace}
          onChange={(e) => setReplace(e.currentTarget.checked)}
        />
        {replace && <Alert color="orange">Alle Einträge deiner Liste werden vorher gelöscht, auch gekaufte.</Alert>}
        {error && <Alert color="red">{error}</Alert>}
        {result && (
          <Alert color={result.errors.length ? 'yellow' : 'teal'} title="Import fertig">
            {result.added} neu, {result.updated} aktualisiert, {result.errors.length} Fehler
            {result.errors.length > 0 && (
              <ScrollArea.Autosize mah={180} mt="xs">
                <List size="sm">
                  {result.errors.map((e) => (
                    <List.Item key={e.index}>
                      Eintrag {e.index + 1} {e.name ? `(${e.name})` : ''}: {e.message}
                    </List.Item>
                  ))}
                </List>
              </ScrollArea.Autosize>
            )}
          </Alert>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {result ? 'Schließen' : 'Abbrechen'}
          </Button>
          {!result && (
            <Button onClick={run} disabled={!file} loading={importItems.isPending}>
              Importieren
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  )
}
