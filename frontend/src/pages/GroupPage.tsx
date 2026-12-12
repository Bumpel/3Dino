import { Badge, Button, Card, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core'
import { Link } from 'react-router'
import { useGroup, useMe } from '../api/queries.ts'

export function GroupPage() {
  const me = useMe().data
  const group = useGroup()
  return (
    <Stack>
      <div>
        <Title order={2}>Gruppe</Title>
        <Text c="dimmed">{group.data?.length ?? 0} Mitglieder</Text>
      </div>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {group.data?.map((m) => (
          <Card key={m.id} withBorder>
            <Group gap="xs">
              <Text fw={600}>{m.displayName}</Text>
              {m.id === me?.id && <Badge variant="light">du</Badge>}
              {m.role === 'admin' && (
                <Badge variant="outline" color="gray">
                  Admin
                </Badge>
              )}
            </Group>
            <Text c="dimmed" size="sm">
              @{m.username}
            </Text>
            <Group gap="xs" mt="sm">
              <Button size="xs" variant="light" component={Link} to={`/models?owner=${m.id}`}>
                {m.models} {m.models === 1 ? 'Modell' : 'Modelle'}
              </Button>
              <Button
                size="xs"
                variant="light"
                component={Link}
                to={m.id === me?.id ? '/wishlist' : `/wishlist/${m.id}`}
              >
                {m.openWishes} {m.openWishes === 1 ? 'Wunsch' : 'Wünsche'}
              </Button>
              <Text size="xs" c="dimmed">
                {m.documents} Dokumente
              </Text>
            </Group>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  )
}
