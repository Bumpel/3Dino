import type { PartSummary } from '@3dino/shared'
import {
  ActionIcon,
  Button,
  Checkbox,
  Divider,
  Drawer,
  Group,
  Image,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { downloadPost } from '../../api/client.ts'
import { useListMutations, usePrintList, usePrintListMutations } from '../../api/werkstatt.ts'
import { formatSize } from '../../lib/format.ts'
import { showError, showSuccess } from '../../lib/notify.ts'
import { NameForm } from './AddToListButton.tsx'
import { LogForm } from './LogForm.tsx'

const ml = (items: PartSummary[], fix: boolean) =>
  items.reduce((s, p) => s + ((p.volumeMm3 ?? 0) * (fix && p.scaleFix ? p.scaleFix.factor ** 3 : 1)) / 1000, 0)

/** Die Druckliste als Schublade: Summe, Export als ZIP, als Liste speichern, Plattenplaner, Druck loggen */
export function PrintListDrawer({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const items = usePrintList().data ?? []
  const { remove, clear } = usePrintListMutations()
  const { save } = useListMutations()
  const navigate = useNavigate()
  const [name, setName] = useState('Druckauftrag')
  const [fix, setFix] = useState(true)
  const [busy, setBusy] = useState(false)
  const fixes = items.filter((p) => p.scaleFix).length

  const exportZip = async () => {
    setBusy(true)
    try {
      await downloadPost('/api/export/print', { fileIds: items.map((p) => p.id), name, fixScale: fix })
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }
  const saveList = () => {
    const id = modals.open({
      title: 'Druckliste als Liste speichern',
      children: (
        <NameForm
          onSave={(n) => {
            modals.close(id)
            save.mutate(
              { name: n, kind: 'selection', items: items.map((p) => ({ fileId: p.id })) },
              { onSuccess: () => showSuccess('Gespeichert'), onError: showError },
            )
          }}
        />
      ),
    })
  }
  const logAll = () => {
    const id = modals.open({
      title: `${items.length} Teile als gedruckt eintragen`,
      children: <LogForm fileIds={items.map((p) => p.id)} onDone={() => modals.close(id)} />,
    })
  }

  return (
    <Drawer opened={opened} onClose={onClose} title="Druckliste" position="right" size="md">
      <Stack>
        <Text size="sm" c="dimmed">
          {items.length} Teile · etwa {ml(items, fix).toLocaleString('de-DE', { maximumFractionDigits: 1 })} ml Harz
          (ohne Supports)
        </Text>
        <ScrollArea.Autosize mah="45vh">
          <Stack gap={6}>
            {items.map((p) => (
              <Group key={p.id} wrap="nowrap" gap="xs">
                {p.thumbUrl ? <Image src={p.thumbUrl} w={44} h={44} fit="contain" bg="#0a0c0f" radius="sm" /> : null}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Text size="sm" truncate component={Link} to={`/parts/${p.id}`} onClick={onClose}>
                    {p.title}
                  </Text>
                  <Text size="xs" c="dimmed" truncate>
                    {p.modelTitle} · {formatSize(p.size)}
                    {p.scaleFix ? ` · Größe ×${Number(p.scaleFix.factor.toPrecision(3))}` : ''}
                  </Text>
                </div>
                <Tooltip label="Entfernen">
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    aria-label={`${p.title} entfernen`}
                    onClick={() => remove.mutate([p.id])}
                  >
                    ×
                  </ActionIcon>
                </Tooltip>
              </Group>
            ))}
            {!items.length && (
              <Text c="dimmed" size="sm">
                Noch leer. Bei einem Teil auf „+“ klicken.
              </Text>
            )}
          </Stack>
        </ScrollArea.Autosize>
        <Divider />
        <TextInput label="Name des Druckauftrags" value={name} onChange={(e) => setName(e.currentTarget.value)} />
        {fixes > 0 && (
          <Checkbox
            label={`Größenkorrekturen anwenden (${fixes} Teile; STL/OBJ/3MF werden als skalierte STL exportiert)`}
            checked={fix}
            onChange={(e) => setFix(e.currentTarget.checked)}
          />
        )}
        <Group grow>
          <Button onClick={exportZip} loading={busy} disabled={!items.length}>
            Als ZIP herunterladen
          </Button>
          <Button
            variant="default"
            disabled={!items.length}
            onClick={() => {
              onClose()
              navigate('/planner')
            }}
          >
            Plattenplaner
          </Button>
        </Group>
        <Group grow>
          <Button variant="default" onClick={saveList} disabled={!items.length}>
            Als Liste speichern
          </Button>
          <Button variant="default" onClick={logAll} disabled={!items.length}>
            Als gedruckt loggen
          </Button>
        </Group>
        <Button
          variant="subtle"
          color="red"
          disabled={!items.length}
          onClick={() =>
            clear.mutate(
              items.map((p) => p.id),
              { onSuccess: () => showSuccess('Geleert (Strg+Z holt sie zurück)') },
            )
          }
        >
          Druckliste leeren
        </Button>
      </Stack>
    </Drawer>
  )
}
