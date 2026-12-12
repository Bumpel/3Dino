import type { WishItem } from '@3dino/shared'
import { STOCK_LABELS } from '@3dino/shared'
import { Modal, Stack, Table, Text } from '@mantine/core'
import { useHistory } from '../api/queries.ts'
import { formatDateTime, formatMoney } from '../lib/format.ts'

/** Kleine Linie des Preisverlaufs (SVG, ohne Diagramm-Bibliothek) */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null
  const min = Math.min(...values)
  const max = Math.max(...values)
  const range = max - min || 1
  const points = values.map((v, i) => `${(i / (values.length - 1)) * 300},${58 - ((v - min) / range) * 52}`).join(' ')
  return (
    <svg viewBox="0 0 300 62" width="100%" height={62} role="img" aria-label="Preisverlauf">
      <polyline points={points} fill="none" stroke="var(--mantine-color-gold-5)" strokeWidth={2} />
    </svg>
  )
}

export function PriceHistoryModal({ item, onClose }: { item: WishItem; onClose: () => void }) {
  const history = useHistory(item.id)
  const rows = history.data ?? []
  const prices = rows.filter((r) => r.price !== null && r.currency === item.currency).map((r) => r.price as number)
  return (
    <Modal opened onClose={onClose} title="Preisverlauf" size="lg">
      <Stack>
        <Text c="dimmed">{item.name}</Text>
        <Sparkline values={prices} />
        {rows.length === 0 ? (
          <Text c="dimmed">Noch keine Einträge.</Text>
        ) : (
          <Table striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Datum</Table.Th>
                <Table.Th ta="right">Preis</Table.Th>
                <Table.Th>Lager</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {[...rows].reverse().map((r) => (
                <Table.Tr key={r.checkedAt}>
                  <Table.Td>{formatDateTime(r.checkedAt)}</Table.Td>
                  <Table.Td ta="right">{formatMoney(r.price, r.currency ?? 'EUR')}</Table.Td>
                  <Table.Td>{r.stock ? STOCK_LABELS[r.stock] : ''}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Modal>
  )
}
