import type { PRINT_RESULTS } from '@3dino/shared'
import { Button, SegmentedControl, Stack, Textarea, TextInput } from '@mantine/core'
import { useState } from 'react'
import { useLogMutations } from '../../api/werkstatt.ts'
import { showError, showSuccess } from '../../lib/notify.ts'

/** Einen Druck eintragen: Datum, geklappt/fehlgeschlagen, Harz, Einstellungen, Notiz */
export function LogForm({ fileIds, onDone }: { fileIds: number[]; onDone: () => void }) {
  const { add } = useLogMutations()
  const [result, setResult] = useState<(typeof PRINT_RESULTS)[number]>('ok')
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10))
  const [resin, setResin] = useState('')
  const [settings, setSettings] = useState('')
  const [note, setNote] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        add.mutate(
          { fileIds, result, date, resin, settings, note },
          {
            onSuccess: (r) => {
              showSuccess(`${r.added} ${r.added === 1 ? 'Druck' : 'Drucke'} eingetragen`)
              onDone()
            },
            onError: showError,
          },
        )
      }}
    >
      <Stack>
        <SegmentedControl
          data={[
            { value: 'ok', label: 'Hat geklappt' },
            { value: 'failed', label: 'Fehldruck' },
          ]}
          value={result}
          onChange={(v) => setResult(v as typeof result)}
        />
        <TextInput type="date" label="Datum" value={date} onChange={(e) => setDate(e.currentTarget.value)} />
        <TextInput
          label="Harz"
          placeholder="z. B. Elegoo ABS-like grau"
          value={resin}
          onChange={(e) => setResin(e.currentTarget.value)}
        />
        <TextInput
          label="Einstellungen"
          placeholder="z. B. 0,05 mm, 2,5 s"
          value={settings}
          onChange={(e) => setSettings(e.currentTarget.value)}
        />
        <Textarea
          label="Notiz"
          placeholder={result === 'failed' ? 'Was ist schiefgegangen?' : ''}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
        />
        <Button type="submit" loading={add.isPending}>
          Eintragen
        </Button>
      </Stack>
    </form>
  )
}
