import type { PartSummary, PlannerSettings, Plate } from '@3dino/shared'
import { copiesOf, MAX_COPIES, PLANNER_DEFAULTS, PRINTERS, plan, saneSettings } from '@3dino/shared'
import {
  Accordion,
  Alert,
  Button,
  Card,
  Center,
  Checkbox,
  Group,
  Image,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core'
import { useEffect, useMemo, useState } from 'react'
import { downloadPost } from '../api/client.ts'
import { usePrintList, useSaveSetting, useSetting } from '../api/werkstatt.ts'
import { showError } from '../lib/notify.ts'

const fmtH = (x: number) =>
  x >= 1 ? `${x.toLocaleString('de-DE', { maximumFractionDigits: 1 })} h` : `${Math.round(x * 60)} min`
const TILE = 256 // Kachelgröße im 6-Ansichten-Bild; "oben" ist Kachel 6 (Spalte 3, Zeile 2)

function PlateSvg({
  plate,
  printer,
  s,
  byId,
}: {
  plate: Plate
  printer: { x: number; y: number }
  s: PlannerSettings
  byId: Map<number, PartSummary>
}) {
  const pad = s.margin
  return (
    <svg
      viewBox={`0 0 ${printer.x} ${printer.y}`}
      role="img"
      aria-label="Belegung der Platte"
      style={{ width: '100%', background: '#0a0c0f', borderRadius: 6 }}
    >
      <rect width={printer.x} height={printer.y} rx={3} fill="#15191f" />
      <rect
        x={pad}
        y={pad}
        width={printer.x - 2 * pad}
        height={printer.y - 2 * pad}
        fill="none"
        stroke="#3a414c"
        strokeDasharray="2 2"
        strokeWidth={0.4}
      />
      {plate.bin.used.map((r, i) => {
        const part = byId.get(r.job.m.id)
        const x = r.x + pad
        const y = r.y + pad
        const w = r.w - s.spacing
        const d = r.h - s.spacing
        const turn = r.rot ? `translate(${x + w} ${y}) rotate(90)` : `translate(${x} ${y})`
        const iw = r.rot ? d : w
        const ih = r.rot ? w : d
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: dieselbe Datei kann mehrfach auf einer Platte liegen
          <g key={i}>
            <title>{`${r.job.m.title}: ${Math.round(r.job.f.w)} × ${Math.round(r.job.f.d)} × ${Math.round(r.job.f.z)} mm`}</title>
            <g transform={turn}>
              {part?.sheetUrl && s.orient === 'stored' ? (
                <svg
                  aria-hidden
                  x={0}
                  y={0}
                  width={iw}
                  height={ih}
                  viewBox={`${TILE * 2} ${TILE} ${TILE} ${TILE}`}
                  preserveAspectRatio="xMidYMid slice"
                >
                  <image href={part.sheetUrl} width={TILE * 3} height={TILE * 2} />
                </svg>
              ) : part?.thumbUrl ? (
                <image href={part.thumbUrl} width={iw} height={ih} preserveAspectRatio="xMidYMid meet" />
              ) : null}
            </g>
            <rect x={x} y={y} width={w} height={d} rx={1} fill="none" stroke="#d9a441" strokeWidth={0.5} />
          </g>
        )
      })}
    </svg>
  )
}

/** Plattenplaner: packt die Druckliste auf die Druckplatte, rechnet Harz und Zeit, vergleicht Drucker */
export function PlannerPage() {
  const items = usePrintList().data
  const stored = useSetting<Partial<PlannerSettings>>('planner')
  const saveSetting = useSaveSetting()
  const [s, setS] = useState<PlannerSettings>(PLANNER_DEFAULTS)
  const [compareAll, setCompareAll] = useState(false)
  const [busy, setBusy] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur beim ersten Laden übernehmen
  useEffect(() => {
    if (stored.data) setS(saneSettings(stored.data))
  }, [stored.isSuccess])
  const update = (patch: Partial<PlannerSettings>) => {
    const next = saneSettings({ ...s, ...patch })
    setS(next)
    saveSetting.mutate({ key: 'planner', value: next })
  }

  const all = useMemo(
    () => [...PRINTERS, { id: 'custom', group: 'Eigener Drucker', name: 'Eigene Größe', ...s.custom, ok: true }],
    [s.custom],
  )
  const printer = all.find((p) => p.id === s.printer) ?? (all[0] as (typeof all)[number])
  const planItems = useMemo(
    () =>
      (items ?? []).map((p) => ({
        id: p.id,
        title: p.title,
        size: p.size,
        volumeMm3: p.volumeMm3,
        scaleFactor: p.scaleFix?.factor ?? null,
      })),
    [items],
  )
  const res = useMemo(() => plan(planItems, printer, s), [planItems, printer, s])
  const byId = useMemo(() => new Map((items ?? []).map((p) => [p.id, p])), [items])

  if (!items) return null
  if (!items.length)
    return (
      <Center py="xl">
        <Text c="dimmed">
          Die Druckliste ist leer. Lege Teile oder ein ganzes Kit hinein, dann zeigt der Planer, wie sie auf die Platte
          passen.
        </Text>
      </Center>
    )

  const ml = res.plates.reduce((a, q) => a + q.ml, 0) * 1.1
  const hours = res.plates.reduce((a, q) => a + q.hours, 0)
  const cost = ((ml * 1.1) / 1000) * s.price
  const planned = items.filter((m) => copiesOf(s, m.id) > 0)
  const wrongSize = s.fixes ? 0 : planned.filter((m) => m.scaleFix).length
  const previews = planned.filter((m) => m.tags?.includes('do not print')).length
  const heavy = res.count + res.tooBigCount > 1500

  const exportPlates = async () => {
    setBusy(true)
    try {
      const members = res.plates.map((q, i) => {
        const counts: Record<string, number> = {}
        for (const r of q.bin.used) counts[r.job.m.id] = (counts[r.job.m.id] ?? 0) + 1
        return { label: `Platte ${i + 1}`, fileIds: Object.keys(counts).map(Number), counts }
      })
      await downloadPost('/api/export/squad', { name: `Platten für ${printer.name}`, members, fixScale: s.fixes })
    } catch (e) {
      showError(e)
    } finally {
      setBusy(false)
    }
  }

  const groups = [...new Set(PRINTERS.map((p) => p.group))]
  return (
    <Stack>
      <Title order={2}>Plattenplaner</Title>
      <Card withBorder>
        <SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
          <Select
            label="Drucker"
            data={[
              ...groups.map((g) => ({
                group: g,
                items: PRINTERS.filter((p) => p.group === g).map((p) => ({
                  value: p.id,
                  label: `${p.name}${p.ok ? '' : ' (Größe prüfen)'}`,
                })),
              })),
              { group: 'Eigener Drucker', items: [{ value: 'custom', label: 'Eigene Größe' }] },
            ]}
            value={s.printer}
            onChange={(v) => update({ printer: v ?? 's4u16' })}
            allowDeselect={false}
          />
          <Select
            label="Ausrichtung"
            data={[
              { value: 'stored', label: 'Wie in der Datei' },
              { value: 'flat', label: 'Liegend, möglichst flach' },
              { value: 'up', label: 'Stehend, möglichst viele' },
            ]}
            value={s.orient}
            onChange={(v) => update({ orient: (v ?? 'stored') as PlannerSettings['orient'] })}
            allowDeselect={false}
          />
          <NumberInput
            label="Abstand zwischen Teilen (mm)"
            min={0}
            step={0.5}
            value={s.spacing}
            onChange={(v) => update({ spacing: Number(v) })}
          />
          <NumberInput
            label="Rand (mm)"
            min={0}
            step={0.5}
            value={s.margin}
            onChange={(v) => update({ margin: Number(v) })}
          />
          <NumberInput
            label="Extra Höhe für Supports und Raft (mm)"
            min={0}
            value={s.extraZ}
            onChange={(v) => update({ extraZ: Number(v) })}
          />
          <NumberInput
            label="Schichthöhe (mm)"
            min={0.01}
            step={0.01}
            decimalScale={3}
            value={s.layer}
            onChange={(v) => update({ layer: Number(v) })}
          />
          <NumberInput
            label="Sekunden pro Schicht"
            min={0.5}
            step={0.5}
            value={s.sec}
            onChange={(v) => update({ sec: Number(v) })}
          />
          <NumberInput
            label="Harzpreis pro kg (€)"
            min={0}
            value={s.price}
            onChange={(v) => update({ price: Number(v) })}
          />
          {s.printer === 'custom' &&
            (['x', 'y', 'z'] as const).map((k) => (
              <NumberInput
                key={k}
                label={`${k.toUpperCase()} (mm)`}
                min={1}
                value={s.custom[k]}
                onChange={(v) => update({ custom: { ...s.custom, [k]: Number(v) } })}
              />
            ))}
        </SimpleGrid>
        <Group mt="md" justify="space-between">
          <Checkbox
            label="Größenkorrekturen verwenden"
            checked={s.fixes}
            onChange={(e) => update({ fixes: e.currentTarget.checked })}
          />
          <Button onClick={exportPlates} loading={busy} disabled={!res.plates.length}>
            Platten als ZIP exportieren
          </Button>
        </Group>
      </Card>
      <Accordion variant="separated">
        <Accordion.Item value="qty">
          <Accordion.Control>Teile und Anzahl ({items.length})</Accordion.Control>
          <Accordion.Panel>
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
              {items.map((m) => (
                <Group key={m.id} wrap="nowrap" gap="xs">
                  {m.thumbUrl && <Image src={m.thumbUrl} w={40} h={40} fit="contain" bg="#0a0c0f" radius="sm" />}
                  <Text size="sm" style={{ flex: 1 }} truncate>
                    {m.title}
                  </Text>
                  <NumberInput
                    aria-label={`Anzahl von ${m.title}`}
                    w={80}
                    size="xs"
                    min={0}
                    max={MAX_COPIES}
                    value={copiesOf(s, m.id)}
                    onChange={(v) => update({ qty: { ...s.qty, [m.id]: Number(v) || 0 } })}
                  />
                </Group>
              ))}
            </SimpleGrid>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
      {!printer.ok && (
        <Alert color="yellow">
          Die Größe des {printer.name} ist nicht aus einer veröffentlichten Angabe bestätigt. Vergleiche sie mit deinem
          Drucker oder nimm „Eigene Größe“.
        </Alert>
      )}
      {wrongSize > 0 && (
        <Alert color="yellow">
          {wrongSize} Dateien haben bekanntermaßen die falsche Größe und sind in Dateigröße geplant. „Größenkorrekturen
          verwenden“ zeigt das echte Ergebnis.
        </Alert>
      )}
      {previews > 0 && (
        <Alert color="yellow">{previews} Vorschau-Dateien sind im Plan, die nicht zum Drucken gedacht sind.</Alert>
      )}
      {res.unknown.length > 0 && (
        <Alert color="yellow">
          {res.unknown.length} Dateien haben keine bekannte Größe und fehlen im Plan:{' '}
          {res.unknown
            .slice(0, 5)
            .map((t) => t.m.title)
            .join(', ')}
          {res.unknown.length > 5 ? ' …' : ''}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        {[
          [res.plates.length, `Platten auf dem ${printer.name}`],
          [res.count, 'Teile platziert'],
          [
            `${Math.round(ml)} ml`,
            s.price
              ? `Harz, grob (etwa ${cost.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })})`
              : 'Harz, grob',
          ],
          [fmtH(hours), 'Druckzeit, grob'],
        ].map(([v, l]) => (
          <Card key={String(l)} withBorder>
            <Text size="xl" fw={700}>
              {v}
            </Text>
            <Text size="sm" c="dimmed">
              {l}
            </Text>
          </Card>
        ))}
      </SimpleGrid>
      {res.tooBig.length > 0 && (
        <Alert color="red" title={`${res.tooBigCount} passen nicht auf diesen Drucker`}>
          {res.tooBig.slice(0, 8).map((t) => (
            <Text key={t.m.id} size="sm">
              {t.n > 1 ? `${t.n}× ` : ''}
              {t.m.title}: {t.why}
              {t.m.scaleFactor && !s.fixes
                ? ' (Datei hat die falsche Größe, „Größenkorrekturen verwenden“ probieren)'
                : ''}
            </Text>
          ))}
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        {res.plates.map((q, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: Platten haben keine ID
          <Card key={i} withBorder>
            <Group justify="space-between" mb="xs">
              <Text fw={700}>Platte {i + 1}</Text>
              <Text size="sm" c="dimmed">
                {q.bin.used.length} Teile · {Math.round(q.fill * 100)} % belegt · höchstes {Math.round(q.tallest)} mm ·{' '}
                {fmtH(q.hours)}
              </Text>
            </Group>
            <PlateSvg plate={q} printer={printer} s={s} byId={byId} />
            <Text size="xs" c="dimmed" mt={4}>
              {q.more ? `Platz für etwa ${q.more} weitere Minis auf 32-mm-Bases.` : 'Diese Platte ist voll.'}
            </Text>
          </Card>
        ))}
      </SimpleGrid>
      <Title order={4}>Dieser Auftrag auf anderen Druckern</Title>
      {heavy && !compareAll ? (
        <Group>
          <Button variant="default" onClick={() => setCompareAll(true)}>
            Alle Drucker vergleichen
          </Button>
          <Text size="sm" c="dimmed">
            Die Liste ist groß, der Vergleich dauert einen Moment.
          </Text>
        </Group>
      ) : (
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Drucker</Table.Th>
              <Table.Th>Bauraum (mm)</Table.Th>
              <Table.Th>Platten</Table.Th>
              <Table.Th>Passt nicht</Table.Th>
              <Table.Th>Druckzeit</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {all
              .filter((x) => x.id !== 'custom' || s.printer === 'custom')
              .map((x) => {
                const r = x.id === printer.id ? res : plan(planItems, x, s)
                return (
                  <Table.Tr
                    key={x.id}
                    style={{
                      cursor: 'pointer',
                      background: x.id === printer.id ? 'var(--mantine-color-gold-9)' : undefined,
                    }}
                    onClick={() => update({ printer: x.id })}
                  >
                    <Table.Td>
                      {x.name}
                      {x.ok ? '' : ' (Größe prüfen)'}
                    </Table.Td>
                    <Table.Td>
                      {Math.round(x.x)} × {Math.round(x.y)} × {Math.round(x.z)}
                    </Table.Td>
                    <Table.Td>{r.plates.length}</Table.Td>
                    <Table.Td>{r.tooBigCount || ''}</Table.Td>
                    <Table.Td>{fmtH(r.plates.reduce((a, q) => a + q.hours, 0))}</Table.Td>
                  </Table.Tr>
                )
              })}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  )
}
