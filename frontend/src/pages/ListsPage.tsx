import type { ListDetail, ListKind } from '@3dino/shared'
import { AspectRatio, Badge, Button, Card, Center, Group, Image, SimpleGrid, Stack, Text, Title } from '@mantine/core'
import { modals } from '@mantine/modals'
import { Link, useNavigate } from 'react-router'
import { api } from '../api/client.ts'
import { useListMutations, useLists, usePrintListMutations } from '../api/werkstatt.ts'
import { NameForm } from '../components/catalog/AddToListButton.tsx'
import { formatDate } from '../lib/format.ts'
import { showError, showSuccess } from '../lib/notify.ts'

const KIND_LABEL: Record<ListKind, string> = { selection: 'Liste', kitbash: 'Kitbash', squad: 'Squad' }

/** Meine gespeicherten Listen, Kitbashes und Squads */
export function ListsPage() {
  const lists = useLists()
  const { rename, remove } = useListMutations()
  const printList = usePrintListMutations()
  const navigate = useNavigate()

  const open = (id: number, kind: ListKind) =>
    navigate(kind === 'kitbash' ? `/kitbash?list=${id}` : kind === 'squad' ? `/squad?list=${id}` : `/lists/${id}`)
  const toPrintList = async (id: number) => {
    try {
      const { list } = await api.get<{ list: ListDetail }>(`/api/lists/${id}`)
      const r = await printList.add.mutateAsync(list.items.map((i) => i.fileId))
      showSuccess(`${r.added} Teile zur Druckliste${list.missing ? ` (${list.missing} gibt es nicht mehr)` : ''}`)
    } catch (e) {
      showError(e)
    }
  }
  const renameList = (id: number) => {
    const mid = modals.open({
      title: 'Umbenennen',
      children: (
        <NameForm
          onSave={(name) => {
            modals.close(mid)
            rename.mutate({ id, name })
          }}
        />
      ),
    })
  }
  const del = (id: number, name: string) =>
    modals.openConfirmModal({
      title: `„${name}“ löschen?`,
      labels: { confirm: 'Löschen', cancel: 'Abbrechen' },
      confirmProps: { color: 'red' },
      onConfirm: () => remove.mutate(id),
    })

  return (
    <Stack>
      <Title order={2}>Meine Listen</Title>
      {lists.data?.length === 0 && (
        <Center py="xl">
          <Text c="dimmed">
            Noch nichts gespeichert. Speichere die Druckliste über ihre Schublade oder einen Kitbash.
          </Text>
        </Center>
      )}
      <SimpleGrid cols={{ base: 1, xs: 2, md: 3, lg: 4 }}>
        {lists.data?.map((l) => (
          <Card key={l.id} withBorder padding={0}>
            <AspectRatio ratio={4 / 3}>
              {l.thumbUrl || l.firstThumbUrl ? (
                <Image src={l.thumbUrl ?? l.firstThumbUrl ?? undefined} alt="" fit="contain" bg="#0a0c0f" />
              ) : (
                <Center bg="#0a0c0f">
                  <Text c="dimmed">Leer</Text>
                </Center>
              )}
            </AspectRatio>
            <Badge pos="absolute" top={8} left={8}>
              {KIND_LABEL[l.kind]}
            </Badge>
            <Stack gap={4} p="sm">
              <Text fw={600} truncate>
                {l.name}
              </Text>
              <Text size="sm" c="dimmed">
                {l.count} Teile · {formatDate(l.updatedAt)}
              </Text>
              <Group gap={4}>
                <Button size="xs" onClick={() => open(l.id, l.kind)}>
                  Öffnen
                </Button>
                <Button size="xs" variant="default" onClick={() => toPrintList(l.id)}>
                  Zur Druckliste
                </Button>
                <Button size="xs" variant="subtle" onClick={() => renameList(l.id)}>
                  Umbenennen
                </Button>
                <Button size="xs" variant="subtle" color="red" onClick={() => del(l.id, l.name)}>
                  Löschen
                </Button>
              </Group>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
      <Text size="sm" c="dimmed">
        Kitbashes legst du im <Link to="/kitbash">Kitbash</Link> an, Squads unter <Link to="/squad">Squad bauen</Link>.
      </Text>
    </Stack>
  )
}
