import type { ModelDetail } from '@3dino/shared'
import { modelMetaSchema } from '@3dino/shared'
import { Autocomplete, Button, Group, Modal, SimpleGrid, Stack, Textarea, TextInput } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useModelFacets, useModelMutations } from '../api/queries.ts'
import { zodValidate } from '../lib/forms.ts'
import { showError, showSuccess } from '../lib/notify.ts'
import { MODEL_CATEGORIES, SCALES, suggestions } from '../lib/suggestions.ts'

export function ModelEditModal({
  model,
  opened,
  onClose,
}: {
  model: ModelDetail
  opened: boolean
  onClose: () => void
}) {
  const { update } = useModelMutations(model.id)
  const facets = useModelFacets().data
  const form = useForm({
    initialValues: {
      title: model.title,
      description: model.description ?? '',
      faction: model.faction ?? '',
      category: model.category ?? '',
      scale: model.scale ?? '',
      tags: model.tags.join(', '),
      unit: model.unit ?? '',
      utype: model.utype ?? '',
      era: model.era ?? '',
      armour: model.armour ?? '',
    },
    validate: zodValidate(modelMetaSchema),
  })
  return (
    <Modal opened={opened} onClose={onClose} title="Modell bearbeiten" size="lg">
      <form
        onSubmit={form.onSubmit((values) =>
          update.mutate(values, {
            onSuccess: () => {
              showSuccess('Gespeichert')
              onClose()
            },
            onError: showError,
          }),
        )}
      >
        <Stack>
          <TextInput label="Titel" required {...form.getInputProps('title')} />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Autocomplete label="Fraktion" data={suggestions('faction', facets)} {...form.getInputProps('faction')} />
            <Autocomplete
              label="Kategorie"
              data={suggestions('category', facets, MODEL_CATEGORIES)}
              {...form.getInputProps('category')}
            />
            <Autocomplete label="Maßstab" data={SCALES} {...form.getInputProps('scale')} />
            <TextInput label="Tags (mit Komma getrennt)" {...form.getInputProps('tags')} />
            <TextInput
              label="Einheit (welche Einheit stellt es dar?)"
              placeholder="z. B. Raptors"
              {...form.getInputProps('unit')}
            />
            <Autocomplete
              label="Einheitentyp"
              data={(facets?.utypes ?? [])
                .map((f) => f.value)
                .concat(['Infantry', 'Character', 'Vehicle', 'Monster', 'Bits'])}
              {...form.getInputProps('utype')}
            />
            <Autocomplete label="Ära" data={(facets?.eras ?? []).map((f) => f.value)} {...form.getInputProps('era')} />
            <TextInput
              label="Rüstung (mit Komma getrennt)"
              placeholder="z. B. Mk VI, Mk VII"
              {...form.getInputProps('armour')}
            />
          </SimpleGrid>
          <Textarea label="Beschreibung" autosize minRows={3} {...form.getInputProps('description')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" loading={update.isPending}>
              Speichern
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}
