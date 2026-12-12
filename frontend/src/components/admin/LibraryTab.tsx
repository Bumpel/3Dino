import { Alert, Button, Card, Code, FileButton, Group, List, Progress, Stack, Table, Text, Title } from '@mantine/core'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { api, upload } from '../../api/client.ts'
import { useModelFacets } from '../../api/queries.ts'
import { refreshParts, useLibrary, useLibraryScan } from '../../api/werkstatt.ts'
import { formatDateTime } from '../../lib/format.ts'
import { showError, showSuccess } from '../../lib/notify.ts'

type Result = Record<string, number>
const RESULT_LABELS: Record<string, string> = {
  marks: 'Markierungen',
  edits: 'Bearbeitungen',
  log: 'Druck-Log-Einträge',
  photos: 'Fotos',
  recipes: 'Farbrezepte',
  rosters: 'Armeelisten',
  wanted: 'Gesucht-Einträge',
  lists: 'Listen und Kitbashes',
  scaleFixes: 'Größenkorrekturen',
  flags: 'Meldungen',
  arrangements: 'Kit-Anordnungen',
  unmatched: 'übersprungen (Datei nicht in der Web-Bibliothek)',
}

/** Bestehende Bibliothek einlesen und Daten aus der Desktop-App übernehmen */
export function LibraryTab() {
  const lib = useLibrary().data
  const scan = useLibraryScan()
  const facets = useModelFacets().data
  const qc = useQueryClient()
  const [progress, setProgress] = useState<number | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const s = lib?.status

  const importDesktop = async (file: File | null) => {
    if (!file) return
    const form = new FormData()
    form.append('file', file, file.name)
    try {
      setProgress(0)
      const r = await upload<{ result: Result }>('/api/admin/desktop-import', form, setProgress)
      setResult(r.result)
      refreshParts(qc)
      showSuccess('Desktop-Daten übernommen')
    } catch (e) {
      showError(e)
    } finally {
      setProgress(null)
    }
  }

  return (
    <Stack>
      <Card withBorder>
        <Title order={4}>Bibliothek importieren</Title>
        <Text size="sm" c="dimmed" mb="sm">
          Liest den Ordner mit deinen Modellen (ZIP, RAR, 7z und lose Dateien). Jedes Archiv wird ein Kit, lose Dateien
          eines Ordners bilden zusammen ein Kit. Der Ordner wird nur gelesen. Ein zweiter Lauf nimmt nur Neues und
          Geändertes.
        </Text>
        {!lib?.configured ? (
          <Alert color="yellow" title="Kein Bibliotheksordner eingestellt">
            Setze <Code>LIBRARY_DIR</Code> in <Code>.env</Code> (siehe docs/web/betrieb.md) und starte neu.
          </Alert>
        ) : (
          <Stack gap="xs">
            <Text size="sm">
              Ordner: <Code>{lib.libraryDir}</Code> · 7-Zip für RAR/7z:{' '}
              {lib.sevenZip ? 'vorhanden' : 'fehlt (nur ZIP möglich)'}
            </Text>
            <Text size="sm">
              Bisher: {lib.summary.done} Kits importiert, {lib.summary.copies} exakte Kopien übersprungen,{' '}
              {lib.summary.empty} ohne Modelle, {lib.summary.errors.length} mit Fehler
            </Text>
            <Group>
              <Button
                onClick={() => scan.mutate(undefined, { onError: showError })}
                loading={s?.running}
                disabled={s?.running}
              >
                {s?.finishedAt ? 'Erneut einlesen' : 'Jetzt einlesen'}
              </Button>
              {facets?.totals.pending ? (
                <Text size="sm" c="dimmed">
                  {facets.totals.pending} Dateien werden noch ausgewertet (Vorschaubilder)
                </Text>
              ) : null}
            </Group>
            {s?.running && (
              <>
                <Progress value={s.total ? (s.done / s.total) * 100 : 0} animated aria-label="Fortschritt" />
                <Text size="xs" c="dimmed">
                  {s.done} von {s.total} · {s.current}
                </Text>
              </>
            )}
            {s?.finishedAt && !s.running && (
              <Text size="sm">
                Letzter Lauf ({formatDateTime(s.finishedAt)}): {s.added} neu, {s.updated} aktualisiert, {s.skipped}{' '}
                unverändert, {s.copies} Kopien
              </Text>
            )}
            {(s?.errors.length ?? 0) > 0 && (
              <Alert color="red" title="Fehler">
                <List size="sm">
                  {s?.errors.slice(0, 20).map((e) => (
                    <List.Item key={e}>{e}</List.Item>
                  ))}
                </List>
              </Alert>
            )}
          </Stack>
        )}
      </Card>
      <Card withBorder>
        <Title order={4}>Daten aus der Desktop-App übernehmen</Title>
        <Text size="sm" c="dimmed" mb="sm">
          Lade <Code>data/catalog.db</Code> hoch, oder eine ZIP des ganzen <Code>data</Code>-Ordners (dann kommen auch
          die Fotos mit). Übernommen werden Markierungen, Druck-Log, Listen und Kitbashes, Farbrezepte, Armeelisten,
          Gesucht, Größenkorrekturen, Meldungen und Kit-Anordnungen – für dich als Benutzer. Zugeordnet wird über den
          Dateiinhalt; importiere also vorher die Bibliothek. Mehrfaches Hochladen verdoppelt nichts.
        </Text>
        <Group>
          <FileButton onChange={importDesktop} accept=".db,.zip,application/zip,application/octet-stream">
            {(props) => (
              <Button {...props} loading={progress !== null}>
                catalog.db oder data.zip wählen
              </Button>
            )}
          </FileButton>
          {progress !== null && <Progress value={progress * 100} w={200} aria-label="Hochladen" />}
        </Group>
        {result && (
          <Table mt="sm" maw={500}>
            <Table.Tbody>
              {Object.entries(result).map(([k, v]) => (
                <Table.Tr key={k}>
                  <Table.Td>{RESULT_LABELS[k] ?? k}</Table.Td>
                  <Table.Td>{v}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Card>
      <Card withBorder>
        <Title order={4}>Auswertung</Title>
        <Text size="sm" c="dimmed" mb="sm">
          Neue Dateien bekommen im Hintergrund Maße und Vorschaubilder. Läuft das nicht weiter (z. B. nach einem
          Absturz), hier anstoßen.
        </Text>
        <Button
          variant="default"
          onClick={() => api.post('/api/admin/process').then(() => showSuccess('Angestoßen'), showError)}
        >
          Auswertung anstoßen
        </Button>
      </Card>
    </Stack>
  )
}
