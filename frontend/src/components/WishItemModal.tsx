import type { WishItem } from '@3dino/shared'
import {
  CURRENCIES,
  STOCK_LABELS,
  STOCK_VALUES,
  WISH_CATEGORIES,
  WISH_CATEGORY_LABELS,
  wishItemInputSchema,
} from '@3dino/shared'
import { Button, Group, Modal, Select, SimpleGrid, Stack, Text, Textarea, TextInput } from '@mantine/core'
import { useForm } from '@mantine/form'
import { useState } from 'react'
import { lookupUrl, useWishMutations } from '../api/queries.ts'
import { formatMoney } from '../lib/format.ts'
import { zodValidate } from '../lib/forms.ts'
import { showError, showSuccess } from '../lib/notify.ts'

const empty = {
  url: '',
  name: '',
  shop: '',
  faction: '',
  price: '',
  currency: 'EUR',
  category: 'other',
  stock: 'unknown',
  availability: '',
  description: '',
  note: '',
}

/** Wunsch anlegen (item = null) oder bearbeiten */
export function WishItemModal({ item, onClose }: { item: WishItem | null; onClose: () => void }) {
  const { create, update } = useWishMutations()
  const [lookupMessage, setLookupMessage] = useState<string | null>(null)
  const [looking, setLooking] = useState(false)
  const form = useForm({
    initialValues: item
      ? {
          url: item.url ?? '',
          name: item.name,
          shop: item.shop ?? '',
          faction: item.faction ?? '',
          price: item.price === null ? '' : String(item.price).replace('.', ','),
          currency: item.currency,
          category: item.category,
          stock: item.stock,
          availability: item.availability ?? '',
          description: item.description ?? '',
          note: item.note ?? '',
        }
      : empty,
    validate: zodValidate(wishItemInputSchema),
  })

  const lookup = async () => {
    const url = form.values.url.trim()
    if (!url) return
    setLooking(true)
    setLookupMessage('Frage den Shop …')
    try {
      const r = await lookupUrl(url)
      if (!form.values.shop && r.shop) form.setFieldValue('shop', r.shop)
      if (!r.ok) {
        setLookupMessage(r.message)
        return
      }
      if (r.name && !form.values.name) form.setFieldValue('name', r.name)
      if (r.price !== null) form.setFieldValue('price', String(r.price).replace('.', ','))
      if (r.currency && (CURRENCIES as readonly string[]).includes(r.currency))
        form.setFieldValue('currency', r.currency)
      if (r.stock) form.setFieldValue('stock', r.stock)
      setLookupMessage(`Gefunden: ${r.name ?? ''} ${r.price !== null ? formatMoney(r.price, r.currency ?? 'EUR') : ''}`)
    } catch (error) {
      setLookupMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setLooking(false)
    }
  }

  const submit = form.onSubmit((values) => {
    const data = wishItemInputSchema.parse(values)
    const options = {
      onSuccess: () => {
        showSuccess('Gespeichert')
        onClose()
      },
      onError: showError,
    }
    if (item) update.mutate({ id: item.id, ...data }, options)
    else create.mutate(data, options)
  })

  return (
    <Modal opened onClose={onClose} title={item ? 'Wunsch bearbeiten' : 'Wunsch hinzufügen'} size="lg">
      <form onSubmit={submit}>
        <Stack>
          <Group align="end" wrap="nowrap">
            <TextInput
              label="Link zum Produkt"
              placeholder="https://…"
              style={{ flex: 1 }}
              {...form.getInputProps('url')}
            />
            <Button
              variant="default"
              onClick={lookup}
              loading={looking}
              title="Name, Preis und Lagerstand aus dem Shop holen"
            >
              Daten holen
            </Button>
          </Group>
          {lookupMessage && (
            <Text size="sm" c="dimmed">
              {lookupMessage}
            </Text>
          )}
          <TextInput label="Name" required {...form.getInputProps('name')} />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput label="Shop" {...form.getInputProps('shop')} />
            <TextInput label="Fraktion" {...form.getInputProps('faction')} />
            <TextInput label="Preis" placeholder="z. B. 12,79" inputMode="decimal" {...form.getInputProps('price')} />
            <Select label="Währung" data={[...CURRENCIES]} allowDeselect={false} {...form.getInputProps('currency')} />
            <Select
              label="Kategorie"
              data={WISH_CATEGORIES.map((c) => ({ value: c, label: WISH_CATEGORY_LABELS[c] }))}
              allowDeselect={false}
              {...form.getInputProps('category')}
            />
            <Select
              label="Lagerstand"
              data={STOCK_VALUES.map((s) => ({ value: s, label: STOCK_LABELS[s] }))}
              allowDeselect={false}
              {...form.getInputProps('stock')}
            />
          </SimpleGrid>
          <TextInput
            label="Verfügbarkeit (Text)"
            placeholder="z. B. Versandfertig in 3 Wochen"
            {...form.getInputProps('availability')}
          />
          <Textarea label="Beschreibung" autosize minRows={2} {...form.getInputProps('description')} />
          <TextInput label="Notiz" {...form.getInputProps('note')} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" loading={create.isPending || update.isPending}>
              Speichern
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}
