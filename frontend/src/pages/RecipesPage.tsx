import type { Recipe } from '@3dino/shared'
import {
  Badge,
  Button,
  Card,
  Center,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { useState } from 'react'
import { Link } from 'react-router'
import { useRecipeMutations, useRecipes } from '../api/werkstatt.ts'
import { showError } from '../lib/notify.ts'

function RecipeForm({ recipe, onClose }: { recipe: Recipe | null; onClose: () => void }) {
  const { save } = useRecipeMutations()
  const [v, setV] = useState({
    name: recipe?.name ?? '',
    faction: recipe?.faction ?? '',
    paints: recipe?.paints ?? '',
    steps: recipe?.steps ?? '',
  })
  return (
    <Stack>
      <Group grow>
        <TextInput
          label="Name"
          placeholder="z. B. Nachtblaue Rüstung"
          value={v.name}
          onChange={(e) => setV({ ...v, name: e.currentTarget.value })}
        />
        <TextInput
          label="Fraktion"
          value={v.faction}
          onChange={(e) => setV({ ...v, faction: e.currentTarget.value })}
        />
      </Group>
      <Textarea
        label="Farben"
        description="eine pro Zeile"
        autosize
        minRows={3}
        value={v.paints}
        onChange={(e) => setV({ ...v, paints: e.currentTarget.value })}
      />
      <Textarea
        label="Schritte"
        autosize
        minRows={4}
        value={v.steps}
        onChange={(e) => setV({ ...v, steps: e.currentTarget.value })}
      />
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          Abbrechen
        </Button>
        <Button
          loading={save.isPending}
          onClick={() => save.mutate({ id: recipe?.id, ...v }, { onSuccess: onClose, onError: showError })}
        >
          Speichern
        </Button>
      </Group>
    </Stack>
  )
}

/** Farbrezepte; mit Modellen verknüpft man sie auf der Seite des Teils */
export function RecipesPage() {
  const recipes = useRecipes().data
  const { remove } = useRecipeMutations()
  const [editing, setEditing] = useState<Recipe | 'new' | null>(null)
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Farbrezepte</Title>
        <Button onClick={() => setEditing('new')}>+ Neues Rezept</Button>
      </Group>
      {recipes?.length === 0 && (
        <Center py="xl">
          <Text c="dimmed">Noch keine Rezepte. Mit einem Modell verknüpfst du ein Rezept auf der Seite des Teils.</Text>
        </Center>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
        {recipes?.map((r) => (
          <Card key={r.id} withBorder>
            <Group justify="space-between" mb={4}>
              <Text fw={700}>{r.name}</Text>
              {r.faction && <Badge variant="light">{r.faction}</Badge>}
            </Group>
            {r.paints && (
              <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                {r.paints}
              </Text>
            )}
            {r.steps && (
              <Text size="sm" c="dimmed" mt="xs" style={{ whiteSpace: 'pre-wrap' }}>
                {r.steps}
              </Text>
            )}
            <Group mt="sm" justify="space-between">
              <Text size="xs" c="dimmed">
                {r.models ? (
                  <Link to="/models?view=parts&mine=painted">{r.models} Modelle verknüpft</Link>
                ) : (
                  'noch mit keinem Modell verknüpft'
                )}
              </Text>
              <Group gap={4}>
                <Button size="xs" variant="default" onClick={() => setEditing(r)}>
                  Bearbeiten
                </Button>
                <Button
                  size="xs"
                  variant="subtle"
                  color="red"
                  onClick={() =>
                    modals.openConfirmModal({
                      title: `„${r.name}“ löschen?`,
                      labels: { confirm: 'Löschen', cancel: 'Abbrechen' },
                      confirmProps: { color: 'red' },
                      onConfirm: () => remove.mutate(r.id),
                    })
                  }
                >
                  Löschen
                </Button>
              </Group>
            </Group>
          </Card>
        ))}
      </SimpleGrid>
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Neues Rezept' : 'Rezept bearbeiten'}
        size="lg"
      >
        {editing !== null && (
          <RecipeForm recipe={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
        )}
      </Modal>
    </Stack>
  )
}
