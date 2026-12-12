import { Card, Center, Group, Image, Progress, SimpleGrid, Stack, Table, Text, Title } from '@mantine/core'
import { Link, useNavigate } from 'react-router'
import { useArmy, usePhotos } from '../api/werkstatt.ts'

/** Was ich gedruckt und bemalt habe, je Fraktion, dazu meine Fotos */
export function ArmyPage() {
  const rows = useArmy().data ?? []
  const photos = usePhotos(true).data ?? []
  const navigate = useNavigate()
  const sum = (k: 'copies' | 'paintedCopies') => rows.reduce((a, r) => a + r[k], 0)
  const copies = sum('copies')
  const painted = sum('paintedCopies')
  const max = Math.max(1, ...rows.map((r) => r.copies))
  const tiles = [
    [copies, 'Modelle gedruckt'],
    [painted, 'bemalt'],
    [copies - painted, 'noch zu bemalen'],
    [`${copies ? Math.round((painted / copies) * 100) : 0} %`, 'schon bemalt'],
  ] as const
  return (
    <Stack>
      <Title order={2}>Meine Armee</Title>
      {!rows.length ? (
        <Center py="xl">
          <Text c="dimmed">
            Noch nichts hier. Markiere Modelle als gedruckt oder bemalt, dann erscheint deine Armee.
          </Text>
        </Center>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4 }}>
            {tiles.map(([v, l]) => (
              <Card key={l} withBorder>
                <Text size="xl" fw={700}>
                  {typeof v === 'number' ? v.toLocaleString('de-DE') : v}
                </Text>
                <Text size="sm" c="dimmed">
                  {l}
                </Text>
              </Card>
            ))}
          </SimpleGrid>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Fraktion</Table.Th>
                <Table.Th>Gedruckt</Table.Th>
                <Table.Th>Bemalt</Table.Th>
                <Table.Th w="40%">Fortschritt</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr
                  key={r.faction}
                  style={{ cursor: 'pointer' }}
                  title={`${r.faction}: gedruckte Modelle zeigen`}
                  onClick={() =>
                    navigate(
                      `/models?view=parts&mine=printed${r.faction === 'Unbekannt' ? '&faction=(none)' : `&faction=${encodeURIComponent(r.faction)}`}`,
                    )
                  }
                >
                  <Table.Td>{r.faction}</Table.Td>
                  <Table.Td>{r.copies}</Table.Td>
                  <Table.Td>{r.paintedCopies}</Table.Td>
                  <Table.Td>
                    <div style={{ width: `${Math.max(4, (r.copies / max) * 100)}%` }}>
                      <Progress
                        value={(r.paintedCopies / Math.max(1, r.copies)) * 100}
                        color="grape"
                        size="lg"
                        aria-label={`${r.paintedCopies} von ${r.copies} bemalt`}
                      />
                    </div>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </>
      )}
      {photos.length > 0 && (
        <>
          <Title order={4}>Meine bemalten Minis ({photos.length})</Title>
          <SimpleGrid cols={{ base: 2, sm: 4, lg: 6 }}>
            {photos.map((p) => (
              <Card key={p.id} withBorder padding={0}>
                {p.fileId ? (
                  <Link to={`/parts/${p.fileId}`}>
                    <Image src={p.url} alt="Mein Foto" h={180} fit="cover" />
                  </Link>
                ) : (
                  <Image src={p.url} alt="Mein Foto" h={180} fit="cover" />
                )}
              </Card>
            ))}
          </SimpleGrid>
        </>
      )}
      <Group />
    </Stack>
  )
}
