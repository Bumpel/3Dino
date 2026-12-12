import { Alert, Anchor, Button, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core'
import { Link, useParams } from 'react-router'
import { useList, usePrintListMutations } from '../api/werkstatt.ts'
import { PartCard } from '../components/catalog/PartCard.tsx'
import { showError, showSuccess } from '../lib/notify.ts'

export function ListPage() {
  const id = Number(useParams().id)
  const list = useList(id)
  const printList = usePrintListMutations()
  const l = list.data
  if (list.isError) return <Text c="red">{list.error.message}</Text>
  if (!l) return null
  return (
    <Stack>
      <div>
        <Anchor component={Link} to="/lists" size="sm" c="dimmed">
          ← Meine Listen
        </Anchor>
        <Title order={2}>{l.name}</Title>
      </div>
      {l.missing > 0 && (
        <Alert color="yellow">{l.missing} Teile dieser Liste gibt es nicht mehr in der Bibliothek.</Alert>
      )}
      <Group>
        <Button
          onClick={() =>
            printList.add.mutate(
              l.items.map((i) => i.fileId),
              { onSuccess: (r) => showSuccess(`${r.added} Teile zur Druckliste`), onError: showError },
            )
          }
        >
          Alle zur Druckliste
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 2, sm: 3, md: 4, lg: 6 }}>
        {l.items.map((i) => (
          <PartCard key={i.fileId} part={i.part} />
        ))}
      </SimpleGrid>
    </Stack>
  )
}
