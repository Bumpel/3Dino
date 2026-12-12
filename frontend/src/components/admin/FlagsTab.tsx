import { PART_LABELS } from '@3dino/shared'
import { Anchor, Badge, Button, Center, Group, Image, SegmentedControl, Stack, Table, Text } from '@mantine/core'
import { useState } from 'react'
import { Link } from 'react-router'
import { useFlags, useResolveFlag } from '../../api/werkstatt.ts'
import { formatDate } from '../../lib/format.ts'
import { showError } from '../../lib/notify.ts'

/** Meldungen der Mitglieder ("Label falsch?") prüfen: Vorschlag übernehmen oder verwerfen */
export function FlagsTab() {
  const [status, setStatus] = useState<'open' | 'all'>('open')
  const flags = useFlags(status).data ?? []
  const resolve = useResolveFlag()
  const act = (id: number, action: 'apply' | 'dismiss') => resolve.mutate({ id, action }, { onError: showError })
  return (
    <Stack>
      <SegmentedControl
        w={260}
        data={[
          { value: 'open', label: 'Offen' },
          { value: 'all', label: 'Alle' },
        ]}
        value={status}
        onChange={(v) => setStatus(v as typeof status)}
      />
      {!flags.length ? (
        <Center py="xl">
          <Text c="dimmed">Keine Meldungen.</Text>
        </Center>
      ) : (
        <Table.ScrollContainer minWidth={760}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Teil</Table.Th>
                <Table.Th>Jetzt</Table.Th>
                <Table.Th>Vorschlag</Table.Th>
                <Table.Th>Notiz</Table.Th>
                <Table.Th>Von</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {flags.map((f) => (
                <Table.Tr key={f.id}>
                  <Table.Td>
                    {f.file ? (
                      <Group gap="xs" wrap="nowrap">
                        {f.file.thumbUrl && <Image src={f.file.thumbUrl} w={48} h={48} fit="contain" bg="#0a0c0f" />}
                        <div>
                          <Anchor component={Link} to={`/parts/${f.file.id}`} size="sm">
                            {f.file.title}
                          </Anchor>
                          <Text size="xs" c="dimmed">
                            {f.file.modelTitle}
                          </Text>
                        </div>
                      </Group>
                    ) : (
                      <Text size="sm" c="dimmed">
                        Datei gibt es nicht mehr
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{f.file?.part ? (PART_LABELS[f.file.part] ?? f.file.part) : '–'}</Table.Td>
                  <Table.Td>{f.suggestedPart ? (PART_LABELS[f.suggestedPart] ?? f.suggestedPart) : '–'}</Table.Td>
                  <Table.Td>{f.note}</Table.Td>
                  <Table.Td>
                    <Text size="sm">{f.user.displayName}</Text>
                    <Text size="xs" c="dimmed">
                      {formatDate(f.createdAt)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {f.status === 'open' ? (
                      <Group gap={4} wrap="nowrap">
                        <Button size="xs" disabled={!f.suggestedPart} onClick={() => act(f.id, 'apply')}>
                          Übernehmen
                        </Button>
                        <Button size="xs" variant="default" onClick={() => act(f.id, 'dismiss')}>
                          Verwerfen
                        </Button>
                      </Group>
                    ) : (
                      <Badge variant="light" color={f.status === 'applied' ? 'teal' : 'gray'}>
                        {f.status === 'applied' ? 'übernommen' : 'verworfen'}
                      </Badge>
                    )}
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
