import type { Roster, RosterInput } from '@3dino/shared'
import { ROSTER_ROLE_LABELS, ROSTER_ROLES } from '@3dino/shared'
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Modal,
  NumberInput,
  Progress,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { useState } from 'react'
import { Link } from 'react-router'
import { useRosterMutations, useRosters } from '../api/werkstatt.ts'
import { showError } from '../lib/notify.ts'

type Unit = { role: (typeof ROSTER_ROLES)[number]; name: string; want: number }

function RosterEditor({ roster, onClose }: { roster: Roster | null; onClose: () => void }) {
  const { save } = useRosterMutations()
  const [name, setName] = useState(roster?.name ?? '')
  const [faction, setFaction] = useState(roster?.faction ?? '')
  const [units, setUnits] = useState<Unit[]>(
    roster?.units.map(({ role, name, want }) => ({ role, name, want })) ?? [{ role: 'HQ', name: '', want: 1 }],
  )
  const set = (i: number, u: Partial<Unit>) => setUnits((list) => list.map((x, k) => (k === i ? { ...x, ...u } : x)))
  return (
    <Stack>
      <Group grow>
        <TextInput
          label="Name"
          placeholder="z. B. Night Lords 2000 Punkte"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <TextInput label="Fraktion" value={faction} onChange={(e) => setFaction(e.currentTarget.value)} />
      </Group>
      <Text size="sm" c="dimmed">
        Der Einheitenname wird in der Bibliothek gesucht (Titel, Einheit, Tags …). Gezählt werden deine gedruckten und
        bemalten Figuren (ganze Modelle und Torsos).
      </Text>
      {units.map((u, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Zeilen haben keine eigene ID
        <Group key={i} wrap="nowrap" align="end">
          <Select
            label={i === 0 ? 'Rolle' : undefined}
            data={ROSTER_ROLES.map((r) => ({ value: r, label: ROSTER_ROLE_LABELS[r] ?? r }))}
            value={u.role}
            onChange={(v) => set(i, { role: (v ?? 'Other') as Unit['role'] })}
            w={150}
          />
          <TextInput
            label={i === 0 ? 'Einheit' : undefined}
            value={u.name}
            onChange={(e) => set(i, { name: e.currentTarget.value })}
            style={{ flex: 1 }}
          />
          <NumberInput
            label={i === 0 ? 'Anzahl' : undefined}
            min={0}
            max={999}
            value={u.want}
            onChange={(v) => set(i, { want: Number(v) || 0 })}
            w={90}
          />
          <ActionIcon
            variant="subtle"
            color="red"
            aria-label="Zeile entfernen"
            onClick={() => setUnits((l) => l.filter((_, k) => k !== i))}
            mb={4}
          >
            ×
          </ActionIcon>
        </Group>
      ))}
      <Button
        variant="default"
        size="xs"
        onClick={() => setUnits((l) => [...l, { role: 'Troops', name: '', want: 1 }])}
      >
        + Einheit
      </Button>
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          Abbrechen
        </Button>
        <Button
          loading={save.isPending}
          onClick={() =>
            save.mutate({ id: roster?.id, name, faction, units } as RosterInput & { id?: number }, {
              onSuccess: onClose,
              onError: showError,
            })
          }
        >
          Speichern
        </Button>
      </Group>
    </Stack>
  )
}

export function RostersPage() {
  const rosters = useRosters().data
  const { remove } = useRosterMutations()
  const [editing, setEditing] = useState<Roster | 'new' | null>(null)
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Armeelisten</Title>
        <Button onClick={() => setEditing('new')}>+ Neue Armeeliste</Button>
      </Group>
      {rosters?.length === 0 && (
        <Center py="xl">
          <Text c="dimmed">Noch keine Armeeliste. Lege eine an und sieh, was dir noch fehlt.</Text>
        </Center>
      )}
      {rosters?.map((r) => {
        const want = r.units.reduce((s, u) => s + u.want, 0)
        const have = r.units.reduce((s, u) => s + Math.min(u.have, u.want), 0)
        const painted = r.units.reduce((s, u) => s + Math.min(u.painted, u.want), 0)
        return (
          <Card key={r.id} withBorder>
            <Group justify="space-between" mb="xs">
              <div>
                <Title order={4}>{r.name}</Title>
                <Text size="sm" c="dimmed">
                  {r.faction ?? 'ohne Fraktion'} · {have} von {want} gedruckt · {painted} bemalt
                </Text>
              </div>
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
            <Progress.Root size="lg" mb="sm">
              <Progress.Section value={(painted / Math.max(1, want)) * 100} color="grape" />
              <Progress.Section value={((have - painted) / Math.max(1, want)) * 100} color="teal" />
            </Progress.Root>
            <Table>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Rolle</Table.Th>
                  <Table.Th>Einheit</Table.Th>
                  <Table.Th>Soll</Table.Th>
                  <Table.Th>Gedruckt</Table.Th>
                  <Table.Th>Bemalt</Table.Th>
                  <Table.Th>Kits</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {r.units.map((u, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: Einheiten haben keine eigene ID
                  <Table.Tr key={i}>
                    <Table.Td>{ROSTER_ROLE_LABELS[u.role] ?? u.role}</Table.Td>
                    <Table.Td>{u.name}</Table.Td>
                    <Table.Td>{u.want}</Table.Td>
                    <Table.Td>
                      <Badge color={u.have >= u.want ? 'teal' : u.have ? 'yellow' : 'gray'} variant="light">
                        {u.have}
                      </Badge>
                    </Table.Td>
                    <Table.Td>{u.painted}</Table.Td>
                    <Table.Td>
                      {u.kits ? (
                        <Anchor component={Link} to={`/models?q=${encodeURIComponent(u.name)}`}>
                          {u.kits} {u.kits === 1 ? 'Kit' : 'Kits'}
                        </Anchor>
                      ) : (
                        <Text size="sm" c="dimmed">
                          keins in der Bibliothek
                        </Text>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
        )
      })}
      <Modal
        opened={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Neue Armeeliste' : 'Armeeliste bearbeiten'}
        size="xl"
      >
        {editing !== null && (
          <RosterEditor roster={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
        )}
      </Modal>
    </Stack>
  )
}
