/**
 * Rückgängig/Wiederholen (Strg+Z / Strg+Y) für Markierungen, Druckliste und Bearbeitungen.
 * Ein kleiner Stapel im Speicher: Jede Aktion legt fest, wie sie sich zurücknehmen und wiederholen lässt.
 */
import { notifications } from '@mantine/notifications'

export interface UndoAction {
  label: string
  undo: () => Promise<unknown>
  redo: () => Promise<unknown>
}

const MAX = 50
const done: UndoAction[] = []
const undone: UndoAction[] = []
let busy = false

export function pushUndo(action: UndoAction): void {
  if (busy) return // während Rückgängig selbst nichts neu aufzeichnen
  done.push(action)
  if (done.length > MAX) done.shift()
  undone.length = 0
}

async function step(from: UndoAction[], to: UndoAction[], what: 'undo' | 'redo'): Promise<void> {
  const action = from.pop()
  if (!action || busy) {
    if (action) from.push(action)
    return
  }
  busy = true
  try {
    await action[what]()
    to.push(action)
    notifications.show({
      message: `${what === 'undo' ? 'Rückgängig' : 'Wiederholt'}: ${action.label}`,
      autoClose: 2000,
    })
  } catch (error) {
    notifications.show({ color: 'red', message: `Ging nicht: ${error instanceof Error ? error.message : error}` })
  } finally {
    busy = false
  }
}

export const undo = () => step(done, undone, 'undo')
export const redo = () => step(undone, done, 'redo')
export const canUndo = () => done.length > 0

/** Tastenkürzel einmal beim Start anmelden (nicht in Eingabefeldern, dort gilt das Rückgängig des Browsers) */
export function installUndoKeys(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
    // Werkzeuge mit eigenem Rückgängig (Kitbash, ganzes Kit in 3D) haben Vorrang
    if (document.querySelector('[data-local-undo]')) return
    if (!(e.ctrlKey || e.metaKey)) return
    const key = e.key.toLowerCase()
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault()
      void undo()
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault()
      void redo()
    }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
