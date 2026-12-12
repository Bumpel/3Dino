import {
  ActionIcon,
  Anchor,
  Badge,
  Center,
  Group,
  SegmentedControl,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core'
import { useState } from 'react'
import { Link } from 'react-router'
import { useLog, useLogMutations, usePrintListMutations } from '../api/werkstatt.ts'
import { showSuccess } from '../lib/notify.ts'

/** Alle meine Drucke; offene Fehldrucke lassen sich als erledigt markieren oder neu in die Druckliste legen */
export function LogPage() {
  const [filter, setFilter] = useState<'all' | 'open'>('all')
  const entries = useLog(filter === 'open').data ?? []
  const { fixed, remove } = useLogMutations()
  const printList = usePrintListMutations()
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Druck-Log</Title>
        <SegmentedControl
          data={[
            { value: 'all', label: 'Alle' },
            { value: 'open', label: 'Offene Fehldrucke' },
          ]}
          value={filter}
          onChange={(v) => setFilter(v as typeof filter)}
        />
      </Group>
      {!entries.length ? (
        <Center py="xl">
          <Text c="dimmed">
            {filter === 'open'
              ? 'Keine offenen Fehldrucke.'
              : 'Noch nichts eingetragen. Drucke trägst du auf der Seite eines Teils oder in der Druckliste ein.'}
          </Text>
        </Center>
      ) : (
        <Table.ScrollContainer minWidth={700}>
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Datum</Table.Th>
                <Table.Th>Datei</Table.Th>
                <Table.Th>Ergebnis</Table.Th>
                <Table.Th>Harz</Table.Th>
                <Table.Th>Einstellungen</Table.Th>
                <Table.Th>Notiz</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {entries.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>{new Date(e.date).toLocaleDateString('de-DE')}</Table.Td>
                  <Table.Td>
                    {e.fileId ? (
                      <Anchor component={Link} to={`/parts/${e.fileId}`} size="sm">
                        {e.fileName}
                      </Anchor>
                    ) : (
                      <Text size="sm">{e.fileName}</Text>
                    )}
                    <Text size="xs" c="dimmed">
                      {e.modelTitle}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {e.result === 'ok' ? (
                      <Badge color="teal" variant="light">
                        gedruckt
                      </Badge>
                    ) : (
                      <Badge color={e.fixed ? 'gray' : 'red'} variant="light">
                        {e.fixed ? 'Fehldruck, erledigt' : 'Fehldruck'}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>{e.resin}</Table.Td>
                  <Table.Td>{e.settings}</Table.Td>
                  <Table.Td>{e.note}</Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      {e.result === 'failed' && !e.fixed && (
                        <>
                          {e.fileId && (
                            <Tooltip label="Zur Druckliste, um es neu zu drucken">
                              <ActionIcon
                                variant="default"
                                aria-label="Neu drucken"
                                onClick={() =>
                                  printList.add.mutate([e.fileId as number], {
                                    onSuccess: () => showSuccess('In der Druckliste'),
                                  })
                                }
                              >
                                ⎙
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <Tooltip label="Als erledigt markieren">
                            <ActionIcon variant="default" aria-label="Erledigt" onClick={() => fixed.mutate(e.id)}>
                              ✓
                            </ActionIcon>
                          </Tooltip>
                        </>
                      )}
                      <Tooltip label="Eintrag löschen">
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          aria-label="Eintrag löschen"
                          onClick={() => remove.mutate(e.id)}
                        >
                          ×
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  )
}
