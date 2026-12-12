import type { ListDetail, ModelSummary, PartSummary } from '@3dino/shared'
import { PART_LABELS } from '@3dino/shared'
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Image,
  NumberInput,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { api, downloadPost } from '../api/client.ts'
import { useMe } from '../api/queries.ts'
import { fetchSquadPool, queryString, useListMutations, usePrintListMutations } from '../api/werkstatt.ts'
import { showError, showSuccess } from '../lib/notify.ts'
import { buildSquad, draw, makeMember, repeats, SQUAD_SLOTS, type Squad } from '../tools/squad/squad.ts'

const SLOT_LABEL: Record<string, string> = {
  legs: 'Beine',
  torso: 'Torso',
  head: 'Kopf',
  armR: 'Rechter Arm',
  armL: 'Linker Arm',
  backpack: 'Rucksack',
  padR: 'Rechter Schulterpanzer',
  padL: 'Linker Schulterpanzer',
}

/** Squad bauen: Kits auswählen, Mitglieder zufällig zusammenstellen, einzelne Teile neu würfeln, exportieren */
export function SquadPage() {
  const me = useMe().data
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [name, setName] = useState('Squad')
  const [size, setSize] = useState<number | string>(10)
  const [heavy, setHeavy] = useState<number | string>(2)
  const [search, setSearch] = useState('')
  const [debounced] = useDebouncedValue(search, 250)
  const [chosen, setChosen] = useState<Map<number, string>>(new Map())
  const [squad, setSquad] = useState<Squad | null>(null)
  const [, force] = useState(0)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const { save } = useListMutations()
  const printList = usePrintListMutations()

  const kits = useQuery({
    queryKey: ['squad-kits', debounced],
    queryFn: () =>
      api.get<{ items: ModelSummary[] }>(
        `/api/models?${queryString({ q: debounced || undefined, sort: 'name', limit: 100 })}`,
      ),
  })

  // ?models=1,2 wählt Kits vor; ?list= lädt einen gespeicherten Squad
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => {
    const models = (params.get('models') ?? '')
      .split(',')
      .map(Number)
      .filter((n) => n > 0)
    const list = Number(params.get('list'))
    ;(async () => {
      try {
        if (models.length) {
          const got = await Promise.all(
            models.map((id) => api.get<{ model: ModelSummary }>(`/api/models/${id}`).then((r) => r.model)),
          )
          setChosen(new Map(got.map((m) => [m.id, m.title])))
        }
        if (list) {
          const { list: l } = await api.get<{ list: ListDetail }>(`/api/lists/${list}`)
          const byId = new Map(l.items.map((i) => [i.fileId, i.part]))
          const members = (
            (l.extra?.members as { label: string; heavy: boolean; parts: Record<string, number> }[]) ?? []
          ).map((m) => ({
            label: m.label,
            heavy: m.heavy,
            parts: Object.fromEntries(
              Object.entries(m.parts)
                .map(([s, id]) => [s, byId.get(id)])
                .filter((x): x is [string, PartSummary] => Boolean(x[1])),
            ),
          }))
          setName(l.name)
          setSquad({ name: l.name, pools: {}, used: {}, members })
        }
      } catch (e) {
        showError(e)
      }
      if (models.length || list) setParams({}, { replace: true })
    })()
  }, [])

  const build = async () => {
    if (!chosen.size) return setStatus('Erst mindestens ein Kit ankreuzen.')
    try {
      const items = await fetchSquadPool([...chosen.keys()])
      const r = buildSquad(name, items, Math.max(1, Math.min(30, Number(size) || 10)), Math.max(0, Number(heavy) || 0))
      setSquad(r.squad)
      setStatus(
        r.missing.length
          ? `Diesen Kits fehlt: ${r.missing.map((p) => PART_LABELS[p] ?? p).join(', ')}. Nimm ein Kit dazu, das das hat.`
          : '',
      )
    } catch (e) {
      showError(e)
    }
  }
  const reroll = (i: number) => {
    if (!squad || !Object.keys(squad.pools).length) return
    squad.members[i] = makeMember(squad, i, squad.members[i]?.heavy ?? false)
    force((x) => x + 1)
  }
  const swap = (i: number, slot: string) => {
    if (!squad || !Object.keys(squad.pools).length) return
    const part = SQUAD_SLOTS.find((x) => x[1] === slot)?.[0] ?? ''
    squad.used[slot] ??= new Set()
    const got = draw(squad.pools[part] ?? [], squad.used[slot] as Set<number>)
    const m = squad.members[i]
    if (got && m) {
      m.parts[slot] = got
      force((x) => x + 1)
    }
  }
  const allIds = () => [...new Set(squad?.members.flatMap((m) => Object.values(m.parts).map((p) => p.id)) ?? [])]
  const saveSquad = () =>
    squad &&
    save.mutate(
      {
        name: squad.name,
        kind: 'squad',
        items: allIds().map((fileId) => ({ fileId })),
        extra: {
          members: squad.members.map((m) => ({
            label: m.label,
            heavy: m.heavy,
            parts: Object.fromEntries(Object.entries(m.parts).map(([s, p]) => [s, p.id])),
          })),
        },
      },
      { onSuccess: () => setStatus(`„${squad.name}“ unter Meine Listen gespeichert.`), onError: showError },
    )
  const exportZip = async () => {
    if (!squad) return
    setBusy(true)
    try {
      await downloadPost('/api/export/squad', {
        name: squad.name,
        members: squad.members.map((m) => ({ label: m.label, fileIds: Object.values(m.parts).map((p) => p.id) })),
      })
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }
  const openInKitbash = (i: number) => {
    const m = squad?.members[i]
    if (!m || !me) return
    try {
      localStorage.setItem(
        `3dino:kitbash-draft:${me.id}`,
        JSON.stringify({
          name: m.label,
          listId: null,
          parts: Object.entries(m.parts).map(([slot, p]) => ({ slot, id: p.id, auto: true, matrix: null })),
        }),
      )
    } catch {}
    navigate('/kitbash')
  }

  const kitList = (kits.data?.items ?? []).filter((k) => k.meshCount > 3 || chosen.has(k.id))
  return (
    <Stack>
      <Title order={2}>Squad bauen</Title>
      <Card withBorder>
        <Group align="end" grow>
          <TextInput label="Name des Squads" value={name} onChange={(e) => setName(e.currentTarget.value)} />
          <NumberInput label="Mitglieder" min={1} max={30} value={size} onChange={setSize} />
          <NumberInput label="Davon mit schweren Waffen" min={0} max={30} value={heavy} onChange={setHeavy} />
        </Group>
        <TextInput
          mt="md"
          label="Kits, aus denen gewürfelt wird"
          placeholder="Kits suchen, z. B. iron warriors"
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
        {chosen.size > 0 && (
          <Group gap={4} mt="xs">
            {[...chosen.entries()].map(([id, title]) => (
              <Badge
                key={id}
                rightSection="×"
                tt="none"
                style={{ cursor: 'pointer' }}
                onClick={() =>
                  setChosen((c) => {
                    const n = new Map(c)
                    n.delete(id)
                    return n
                  })
                }
              >
                {title}
              </Badge>
            ))}
          </Group>
        )}
        <ScrollArea h={180} mt="xs">
          <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing={2}>
            {kitList.map((k) => (
              <Checkbox
                key={k.id}
                label={`${k.title} (${k.meshCount} Teile)`}
                checked={chosen.has(k.id)}
                onChange={(e) => {
                  const on = e.currentTarget.checked
                  setChosen((c) => {
                    const n = new Map(c)
                    if (on) n.set(k.id, k.title)
                    else n.delete(k.id)
                    return n
                  })
                }}
              />
            ))}
          </SimpleGrid>
        </ScrollArea>
        <Group mt="md">
          <Button onClick={build}>Squad bauen</Button>
          {squad && (
            <>
              <Button variant="default" onClick={saveSquad} loading={save.isPending}>
                Speichern
              </Button>
              <Button variant="default" onClick={exportZip} loading={busy}>
                Teile exportieren (ZIP)
              </Button>
              <Button
                variant="default"
                onClick={() =>
                  printList.add.mutate(allIds(), {
                    onSuccess: () =>
                      showSuccess('In der Druckliste. Jedes Teil steht dort einmal, Mengen im Slicer prüfen.'),
                  })
                }
              >
                Zur Druckliste
              </Button>
            </>
          )}
        </Group>
      </Card>
      {status && <Alert color="gray">{status}</Alert>}
      {squad && (
        <>
          <Text c="dimmed" size="sm">
            {squad.members.length} Mitglieder ·{' '}
            {repeats(squad)
              ? `${repeats(squad)} Teile kommen mehrfach vor, weil die Kits zu wenige haben`
              : 'kein Teil kommt doppelt vor'}
          </Text>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            {squad.members.map((m, i) => (
              <Card key={m.label} withBorder>
                <Group justify="space-between" mb="xs">
                  <Group gap="xs">
                    <Text fw={700}>{m.label}</Text>
                    {m.heavy && <Badge color="red">Schwere Waffe</Badge>}
                  </Group>
                  <Group gap={4}>
                    <Button
                      size="compact-xs"
                      variant="default"
                      onClick={() => reroll(i)}
                      disabled={!Object.keys(squad.pools).length}
                    >
                      Neu würfeln
                    </Button>
                    <Button size="compact-xs" variant="default" onClick={() => openInKitbash(i)}>
                      Im Kitbash öffnen
                    </Button>
                  </Group>
                </Group>
                <Group gap={6}>
                  {Object.entries(m.parts).map(([slot, p]) => (
                    <Tooltip key={slot} label={`${SLOT_LABEL[slot] ?? slot}: ${p.title}. Klick tauscht.`}>
                      <UnstyledButton onClick={() => swap(i, slot)} aria-label={`${SLOT_LABEL[slot] ?? slot} tauschen`}>
                        {p.thumbUrl ? (
                          <Image src={p.thumbUrl} w={64} h={64} fit="contain" bg="#0a0c0f" radius="sm" />
                        ) : (
                          <Text size="xs">{p.title}</Text>
                        )}
                      </UnstyledButton>
                    </Tooltip>
                  ))}
                </Group>
              </Card>
            ))}
          </SimpleGrid>
        </>
      )}
    </Stack>
  )
}
