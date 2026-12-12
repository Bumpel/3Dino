import type { ListDetail } from '@3dino/shared'
import { Button, Menu, TextInput } from '@mantine/core'
import { modals } from '@mantine/modals'
import { useState } from 'react'
import { api } from '../../api/client.ts'
import { useListMutations, useLists } from '../../api/werkstatt.ts'
import { showError, showSuccess } from '../../lib/notify.ts'

function NameForm({ onSave }: { onSave: (name: string) => void }) {
  const [name, setName] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSave(name)
      }}
    >
      <TextInput label="Name der Liste" value={name} onChange={(e) => setName(e.currentTarget.value)} data-autofocus />
      <Button type="submit" mt="md" fullWidth>
        Speichern
      </Button>
    </form>
  )
}

/** "Zur Liste": an eine eigene Auswahl-Liste anhängen oder eine neue anlegen */
export function AddToListButton({ fileIds, size = 'sm' }: { fileIds: number[]; size?: 'xs' | 'sm' }) {
  const lists = useLists()
  const { save } = useListMutations()
  const selections = (lists.data ?? []).filter((l) => l.kind === 'selection')

  const append = async (id: number) => {
    try {
      const { list } = await api.get<{ list: ListDetail }>(`/api/lists/${id}`)
      const have = new Set(list.items.map((i) => i.fileId))
      const items = [
        ...list.items.map((i) => ({ fileId: i.fileId })),
        ...fileIds.filter((f) => !have.has(f)).map((fileId) => ({ fileId })),
      ]
      await save.mutateAsync({ id, name: list.name, kind: 'selection', items, extra: list.extra })
      showSuccess(`Zu „${list.name}“ hinzugefügt`)
    } catch (e) {
      showError(e)
    }
  }
  const createNew = () => {
    const id = modals.open({
      title: 'Neue Liste',
      children: (
        <NameForm
          onSave={(name) => {
            modals.close(id)
            save.mutate(
              { name, kind: 'selection', items: fileIds.map((fileId) => ({ fileId })) },
              { onSuccess: () => showSuccess('Liste gespeichert'), onError: showError },
            )
          }}
        />
      ),
    })
  }
  return (
    <Menu>
      <Menu.Target>
        <Button size={size} variant="default" disabled={!fileIds.length}>
          Zur Liste …
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item onClick={createNew}>Neue Liste …</Menu.Item>
        {selections.length > 0 && <Menu.Divider />}
        {selections.map((l) => (
          <Menu.Item key={l.id} onClick={() => append(l.id)}>
            {l.name} ({l.count})
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  )
}

export { NameForm }
