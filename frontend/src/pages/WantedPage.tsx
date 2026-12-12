import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Image,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useWanted, useWantedMutations } from '../api/werkstatt.ts'
import { showError } from '../lib/notify.ts'

/**
 * Gesucht: Modelle, die ich noch nicht habe. Kommt ein passendes Kit in die Bibliothek, zeigt die Navigation ein Badge.
 * (Unterschied zur Wunschliste: die ist zum Kaufen mit Preisen, das hier sucht in der eigenen Bibliothek.)
 */
export function WantedPage() {
  const wanted = useWanted().data
  const { add, remove, seen } = useWantedMutations()
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const newCount = wanted?.reduce((s, w) => s + w.newCount, 0) ?? 0
  // Wer die Seite ansieht, hat die neuen Treffer gesehen (Badge verschwindet beim nächsten Laden)
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Anzahl
  useEffect(() => {
    if (newCount > 0) {
      const t = setTimeout(() => seen.mutate(), 4000)
      return () => clearTimeout(t)
    }
  }, [newCount])
  return (
    <Stack>
      <Title order={2}>Gesucht</Title>
      <Text c="dimmed" size="sm">
        Was dir noch fehlt. Taucht ein passendes Kit in der Bibliothek auf, bekommst du einen Hinweis in der Navigation.
      </Text>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          add.mutate(
            { name, note: note || null },
            {
              onSuccess: () => {
                setName('')
                setNote('')
              },
              onError: showError,
            },
          )
        }}
      >
        <Group align="end">
          <TextInput
            label="Was suchst du?"
            placeholder="z. B. Warp Talons"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <TextInput label="Notiz" value={note} onChange={(e) => setNote(e.currentTarget.value)} style={{ flex: 1 }} />
          <Button type="submit" loading={add.isPending}>
            Hinzufügen
          </Button>
        </Group>
      </form>
      {wanted?.length === 0 && (
        <Center py="xl">
          <Text c="dimmed">Noch nichts gesucht.</Text>
        </Center>
      )}
      {wanted?.map((w) => (
        <Card key={w.id} withBorder>
          <Group justify="space-between" mb="xs">
            <Group gap="xs">
              <Text fw={700}>{w.name}</Text>
              {w.newCount > 0 && <Badge color="red">{w.newCount} neu</Badge>}
              <Text size="sm" c="dimmed">
                {w.kits.length ? `${w.kits.length} passende Kits` : 'noch nichts in der Bibliothek'}
              </Text>
            </Group>
            <ActionIcon
              variant="subtle"
              color="red"
              aria-label={`${w.name} entfernen`}
              onClick={() => remove.mutate(w.id)}
            >
              ×
            </ActionIcon>
          </Group>
          {w.note && (
            <Text size="sm" c="dimmed" mb="xs">
              {w.note}
            </Text>
          )}
          {w.kits.length > 0 && (
            <SimpleGrid cols={{ base: 3, sm: 6, lg: 8 }} spacing="xs">
              {w.kits.map((k) => (
                <Link key={k.id} to={`/models/${k.id}`} title={k.title}>
                  {k.previewUrl ? (
                    <Image src={k.previewUrl} alt={k.title} h={90} fit="contain" bg="#0a0c0f" radius="sm" />
                  ) : (
                    <Text size="xs">{k.title}</Text>
                  )}
                </Link>
              ))}
            </SimpleGrid>
          )}
        </Card>
      ))}
    </Stack>
  )
}
