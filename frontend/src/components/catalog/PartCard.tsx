import type { PartSummary } from '@3dino/shared'
import { PART_LABELS } from '@3dino/shared'
import {
  ActionIcon,
  AspectRatio,
  Badge,
  Card,
  Center,
  Checkbox,
  Group,
  Image,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core'
import { Link } from 'react-router'
import { usePrintListMutations } from '../../api/werkstatt.ts'
import { showError } from '../../lib/notify.ts'
import { MarkControls } from './MarkControls.tsx'

export function PartThumb({ part, height }: { part: PartSummary; height?: number }) {
  if (part.thumbUrl) return <Image src={part.thumbUrl} alt="" fit="contain" loading="lazy" bg="#0a0c0f" h={height} />
  return (
    <Center bg="#0a0c0f" h={height ?? '100%'}>
      <Text size="xs" c="dimmed" ta="center" px="xs">
        {part.renderState === 'pending'
          ? 'Wird ausgewertet …'
          : part.kind === 'other'
            ? `.${part.format}`
            : 'Keine Vorschau'}
      </Text>
    </Center>
  )
}

export function PartBadges({ part }: { part: PartSummary }) {
  return (
    <Group gap={4}>
      {part.part && (
        <Badge size="xs" variant="light">
          {PART_LABELS[part.part] ?? part.part}
        </Badge>
      )}
      {part.support === 'presupported' && (
        <Badge size="xs" color="blue" variant="light">
          Supports
        </Badge>
      )}
      {part.kind === 'slicer' && (
        <Badge size="xs" color="cyan" variant="light">
          Slicer
        </Badge>
      )}
      {part.tags?.includes('do not print') && (
        <Badge size="xs" color="red" variant="light">
          nicht drucken
        </Badge>
      )}
      {part.scaleFix && (
        <Tooltip label={part.scaleFix.why}>
          <Badge size="xs" color="orange" variant="light">
            Größe ×{Number(part.scaleFix.factor.toPrecision(3))}
          </Badge>
        </Tooltip>
      )}
      {part.flag && (
        <Badge size="xs" color="red" variant="outline">
          gemeldet
        </Badge>
      )}
      {part.renderState === 'error' && (
        <Tooltip label={part.analysisError ?? 'Fehler'}>
          <Badge size="xs" color="red">
            Fehler
          </Badge>
        </Tooltip>
      )}
    </Group>
  )
}

/** Kachel eines Teils: Vorschau, Name, Kit, Markierungen, Druckliste. Mit selectable = Auswahl-Häkchen. */
export function PartCard({
  part,
  selected,
  onSelect,
  showKit = true,
}: {
  part: PartSummary
  selected?: boolean
  onSelect?: (on: boolean) => void
  showKit?: boolean
}) {
  const printList = usePrintListMutations()
  const toggle = () => (part.inPrintList ? printList.remove : printList.add).mutate([part.id], { onError: showError })
  return (
    <Card withBorder padding={0} style={{ outline: selected ? '2px solid var(--mantine-color-gold-5)' : undefined }}>
      <Link to={`/parts/${part.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
        <AspectRatio ratio={1}>
          <PartThumb part={part} />
        </AspectRatio>
      </Link>
      {onSelect && (
        <Checkbox
          pos="absolute"
          top={8}
          left={8}
          aria-label={`${part.title} auswählen`}
          checked={Boolean(selected)}
          onChange={(e) => onSelect(e.currentTarget.checked)}
        />
      )}
      <Tooltip label={part.inPrintList ? 'Aus der Druckliste nehmen' : 'Zur Druckliste'}>
        <ActionIcon
          pos="absolute"
          top={8}
          right={8}
          variant={part.inPrintList ? 'filled' : 'default'}
          aria-label={part.inPrintList ? 'Aus der Druckliste nehmen' : 'Zur Druckliste'}
          onClick={toggle}
        >
          {part.inPrintList ? '✓' : '+'}
        </ActionIcon>
      </Tooltip>
      <Stack gap={4} p="xs">
        <Text
          size="sm"
          fw={600}
          lineClamp={2}
          title={part.originalName}
          component={Link}
          to={`/parts/${part.id}`}
          style={{ color: 'inherit', textDecoration: 'none' }}
        >
          {part.title}
        </Text>
        {showKit && (
          <Text size="xs" c="dimmed" truncate component={Link} to={`/models/${part.modelId}`}>
            {part.modelTitle}
          </Text>
        )}
        <PartBadges part={part} />
        <MarkControls part={part} size="sm" />
      </Stack>
    </Card>
  )
}
