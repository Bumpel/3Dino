import type { User } from '@3dino/shared'
import { PRICE_TRIGGER_LABELS, passwordResetSchema, userCreateSchema } from '@3dino/shared'
import {
  Badge,
  Button,
  Code,
  Group,
  Modal,
  Paper,
  PasswordInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useForm } from '@mantine/form'
import { useState } from 'react'
import {
  useCreateUser,
  useMe,
  usePriceRun,
  usePriceRuns,
  usePriceStatus,
  useResetPassword,
  useStartPriceCheck,
  useUpdateUser,
  useUsers,
} from '../api/queries.ts'
import { FlagsTab } from '../components/admin/FlagsTab.tsx'
import { LibraryTab } from '../components/admin/LibraryTab.tsx'
import { formatDateTime, formatRelative } from '../lib/format.ts'
import { zodValidate } from '../lib/forms.ts'
import { showError, showSuccess } from '../lib/notify.ts'

const ROLE_OPTIONS = [
  { value: 'user', label: 'Benutzer' },
  { value: 'admin', label: 'Admin' },
]

function CreateUserModal({ onClose }: { onClose: () => void }) {
  const create = useCreateUser()
  const form = useForm({
    initialValues: { username: '', displayName: '', email: '', role: 'user', password: '' },
    validate: zodValidate(userCreateSchema),
  })
  return (
    <Modal opened onClose={onClose} title="Benutzer anlegen">
      <form
        onSubmit={form.onSubmit((values) =>
          create.mutate(userCreateSchema.parse(values), {
            onSuccess: () => {
              showSuccess(`${values.username} angelegt. Gib das Startpasswort persönlich weiter.`)
              onClose()
            },
            onError: showError,
          }),
        )}
      >
        <Stack>
          <TextInput
            label="Benutzername"
            description="3–32 Zeichen: a–z, 0–9, Punkt, Minus, Unterstrich"
            required
            {...form.getInputProps('username')}
          />
          <TextInput label="Anzeigename" required {...form.getInputProps('displayName')} />
          <TextInput label="E-Mail (optional)" type="email" {...form.getInputProps('email')} />
          <Select label="Rolle" data={ROLE_OPTIONS} allowDeselect={false} {...form.getInputProps('role')} />
          <PasswordInput
            label="Startpasswort"
            description="mindestens 10 Zeichen; kann im Profil geändert werden"
            required
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" loading={create.isPending}>
              Anlegen
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

function ResetPasswordModal({ user, onClose }: { user: User; onClose: () => void }) {
  const reset = useResetPassword()
  const form = useForm({ initialValues: { password: '' }, validate: zodValidate(passwordResetSchema) })
  return (
    <Modal opened onClose={onClose} title={`Neues Passwort für ${user.displayName}`}>
      <form
        onSubmit={form.onSubmit(({ password }) =>
          reset.mutate(
            { id: user.id, password },
            {
              onSuccess: () => {
                showSuccess('Passwort gesetzt. Alle Sitzungen dieses Benutzers wurden beendet.')
                onClose()
              },
              onError: showError,
            },
          ),
        )}
      >
        <Stack>
          <PasswordInput
            label="Neues Passwort"
            required
            autoComplete="new-password"
            {...form.getInputProps('password')}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Abbrechen
            </Button>
            <Button type="submit" loading={reset.isPending}>
              Setzen
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  )
}

function EditUserModal({ user, onClose }: { user: User; onClose: () => void }) {
  const update = useUpdateUser()
  const form = useForm({ initialValues: { displayName: user.displayName, email: user.email ?? '' } })
  return (
    <Modal opened onClose={onClose} title={`@${user.username} bearbeiten`}>
      <form
        onSubmit={form.onSubmit((values) =>
          update.mutate(
            { id: user.id, ...values },
            {
              onSuccess: () => {
                onClose()
                showSuccess('Gespeichert')
              },
              onError: showError,
            },
          ),
        )}
      >
        <Stack>
          <TextInput label="Anzeigename" required {...form.getInputProps('displayName')} />
          <TextInput label="E-Mail" type="email" {...form.getInputProps('email')} />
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

function UsersTab() {
  const me = useMe().data
  const users = useUsers()
  const update = useUpdateUser()
  const [creating, setCreating] = useState(false)
  const [resetting, setResetting] = useState<User | null>(null)
  const [editing, setEditing] = useState<User | null>(null)
  const change = (id: number, data: { role?: 'admin' | 'user'; isActive?: boolean }) =>
    update.mutate({ id, ...data }, { onSuccess: () => showSuccess('Gespeichert'), onError: showError })

  return (
    <Stack>
      <Group justify="space-between">
        <Text c="dimmed" size="sm">
          Deaktivierte Benutzer können sich nicht mehr anmelden; ihre Modelle, Dokumente und Wunschlisten bleiben
          erhalten.
        </Text>
        <Button onClick={() => setCreating(true)}>+ Benutzer anlegen</Button>
      </Group>
      <ScrollArea>
        <Table striped highlightOnHover miw={760}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Name</Table.Th>
              <Table.Th>Benutzername</Table.Th>
              <Table.Th>Rolle</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Zuletzt angemeldet</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {users.data?.map((u) => (
              <Table.Tr key={u.id}>
                <Table.Td>
                  {u.displayName} {u.id === me?.id && <Badge variant="light">du</Badge>}
                  {u.email && (
                    <Text size="xs" c="dimmed">
                      {u.email}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>@{u.username}</Table.Td>
                <Table.Td>
                  <Select
                    size="xs"
                    w={130}
                    data={ROLE_OPTIONS}
                    value={u.role}
                    allowDeselect={false}
                    aria-label="Rolle"
                    onChange={(v) => v && change(u.id, { role: v as 'admin' | 'user' })}
                  />
                </Table.Td>
                <Table.Td>
                  <Select
                    size="xs"
                    w={130}
                    aria-label="Status"
                    allowDeselect={false}
                    data={[
                      { value: 'active', label: 'aktiv' },
                      { value: 'inactive', label: 'deaktiviert' },
                    ]}
                    value={u.isActive ? 'active' : 'inactive'}
                    onChange={(v) => change(u.id, { isActive: v === 'active' })}
                  />
                </Table.Td>
                <Table.Td>{formatRelative(u.lastLoginAt)}</Table.Td>
                <Table.Td>
                  <Group gap={4} wrap="nowrap">
                    <Button size="compact-xs" variant="default" onClick={() => setEditing(u)}>
                      Bearbeiten
                    </Button>
                    <Button size="compact-xs" variant="default" onClick={() => setResetting(u)}>
                      Passwort
                    </Button>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {creating && <CreateUserModal onClose={() => setCreating(false)} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
      {editing && <EditUserModal user={editing} onClose={() => setEditing(null)} />}
    </Stack>
  )
}

function PricesTab() {
  const status = usePriceStatus()
  const runs = usePriceRuns()
  const start = useStartPriceCheck()
  const [logId, setLogId] = useState<number | null>(null)
  const run = usePriceRun(logId)
  const s = status.data

  return (
    <Stack>
      <Paper withBorder p="md">
        <Group justify="space-between">
          <Text size="sm">
            {s?.running
              ? `Läuft … ${s.done} von ${s.total} Adressen`
              : s?.intervalHours
                ? `Automatisch alle ${s.intervalHours} Stunden, nächste Prüfung am ${s.nextRunAt ? formatDateTime(s.nextRunAt) : '–'}.`
                : 'Automatische Prüfung ist ausgeschaltet (PRICE_CHECK_HOURS=0).'}
          </Text>
          <Button
            loading={s?.running || start.isPending}
            onClick={() =>
              start.mutate(undefined, {
                onSuccess: () => {
                  status.refetch()
                  runs.refetch()
                },
                onError: showError,
              })
            }
          >
            Alle Preise jetzt prüfen
          </Button>
        </Group>
      </Paper>
      <Group justify="flex-end">
        <Button size="xs" variant="subtle" onClick={() => runs.refetch()}>
          Aktualisieren
        </Button>
      </Group>
      <ScrollArea>
        <Table striped miw={720}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Start</Table.Th>
              <Table.Th>Art</Table.Th>
              <Table.Th>Von</Table.Th>
              <Table.Th ta="right">geprüft</Table.Th>
              <Table.Th ta="right">geändert</Table.Th>
              <Table.Th ta="right">übersprungen</Table.Th>
              <Table.Th ta="right">Fehler</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {runs.data?.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>{formatDateTime(r.startedAt)}</Table.Td>
                <Table.Td>{PRICE_TRIGGER_LABELS[r.trigger]}</Table.Td>
                <Table.Td>{r.startedBy ?? ''}</Table.Td>
                <Table.Td ta="right">{r.checked}</Table.Td>
                <Table.Td ta="right">{r.changed}</Table.Td>
                <Table.Td ta="right">{r.skipped}</Table.Td>
                <Table.Td ta="right">{r.errors}</Table.Td>
                <Table.Td>
                  {r.finishedAt ? (
                    <Button size="compact-xs" variant="default" onClick={() => setLogId(r.id)}>
                      Protokoll
                    </Button>
                  ) : (
                    <Text size="xs" c="dimmed">
                      läuft
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {runs.data?.length === 0 && <Text c="dimmed">Noch keine Prüfung gelaufen.</Text>}
      <Modal
        opened={logId !== null}
        onClose={() => setLogId(null)}
        title={run.data ? `Protokoll vom ${formatDateTime(run.data.startedAt)}` : 'Protokoll'}
        size="xl"
      >
        <Code block style={{ whiteSpace: 'pre-wrap', maxHeight: '60vh', overflow: 'auto' }}>
          {run.data?.log || '(leer)'}
        </Code>
        <Text size="xs" c="dimmed" mt="xs">
          * = geändert, ! = Fehler
        </Text>
      </Modal>
    </Stack>
  )
}

export function AdminPage() {
  return (
    <Stack>
      <Title order={2}>Verwaltung</Title>
      <Tabs defaultValue="users">
        <Tabs.List>
          <Tabs.Tab value="users">Benutzer</Tabs.Tab>
          <Tabs.Tab value="prices">Preisprüfung</Tabs.Tab>
          <Tabs.Tab value="library">Bibliothek und Desktop-Import</Tabs.Tab>
          <Tabs.Tab value="flags">Meldungen</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="users" pt="md">
          <UsersTab />
        </Tabs.Panel>
        <Tabs.Panel value="prices" pt="md">
          <PricesTab />
        </Tabs.Panel>
        <Tabs.Panel value="library" pt="md">
          <LibraryTab />
        </Tabs.Panel>
        <Tabs.Panel value="flags" pt="md">
          <FlagsTab />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  )
}
