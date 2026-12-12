import type { PartSummary } from '@3dino/shared'
import { ActionIcon, Group, NumberInput, Tooltip } from '@mantine/core'
import { useSetMark } from '../../api/werkstatt.ts'
import { showError } from '../../lib/notify.ts'

/** Favorit, gedruckt (mit Menge), bemalt – mit den Regeln der Desktop-App (macht der Server) */
export function MarkControls({
  part,
  size = 'md',
  withQty = false,
}: {
  part: PartSummary
  size?: 'sm' | 'md'
  withQty?: boolean
}) {
  const setMark = useSetMark()
  const m = part.mark
  const change = (c: Parameters<typeof setMark.mutate>[0]['change']) =>
    setMark.mutate({ part, change: c }, { onError: showError })
  return (
    <Group gap={4} wrap="nowrap" onClick={(e) => e.preventDefault()}>
      <Tooltip label={m?.favourite ? 'Kein Favorit mehr' : 'Favorit'}>
        <ActionIcon
          size={size}
          variant={m?.favourite ? 'filled' : 'subtle'}
          color="yellow"
          aria-label="Favorit"
          aria-pressed={Boolean(m?.favourite)}
          onClick={() => change({ favourite: !m?.favourite })}
        >
          ★
        </ActionIcon>
      </Tooltip>
      <Tooltip label={m?.printed ? 'Nicht mehr gedruckt' : 'Gedruckt'}>
        <ActionIcon
          size={size}
          variant={m?.printed ? 'filled' : 'subtle'}
          color="teal"
          aria-label="Gedruckt"
          aria-pressed={Boolean(m?.printed)}
          onClick={() => change({ printed: !m?.printed })}
        >
          ⎙
        </ActionIcon>
      </Tooltip>
      <Tooltip label={m?.painted ? 'Nicht mehr bemalt' : 'Bemalt'}>
        <ActionIcon
          size={size}
          variant={m?.painted ? 'filled' : 'subtle'}
          color="grape"
          aria-label="Bemalt"
          aria-pressed={Boolean(m?.painted)}
          onClick={() => change({ painted: !m?.painted })}
        >
          🖌
        </ActionIcon>
      </Tooltip>
      {withQty && (
        <NumberInput
          aria-label="Anzahl gedruckt"
          size="xs"
          w={80}
          min={0}
          max={9999}
          value={m?.qty ?? 0}
          onChange={(v) => change({ qty: Number(v) || 0 })}
        />
      )}
    </Group>
  )
}
