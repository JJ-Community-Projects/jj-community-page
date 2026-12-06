/** Copy of format.ts's `plural`, so this stays dependency-free. */
const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`

// The reader's single undo slot: last own "mark as read" or "Mark all read". Pure, no Solid.

export type UndoSlot =
  | {
      kind: 'one'
      /** A new mark replaces the slot and restarts the bar's timer. */
      seq: number
      id: string
      /** "£25.00 from Example Donor" */
      label: string
      /** Server has the mark, so the unmark can go out. */
      settled: boolean
    }
  | {
      kind: 'all'
      seq: number
      /** Local estimate until the server's count arrives. */
      count: number
      /** null until the server answers. */
      token: string | null
      /** Rows it removed from the visible page (they get the enter animation back). */
      leftIds: string[]
      settled: boolean
    }

/** Paused while hovered or focused. */
export const UNDO_MS = 10_000

export const UNDO_HINT = 'Undo with Ctrl+Z'

export const oneSlot = (seq: number, id: string, label: string): UndoSlot => ({
  kind: 'one',
  seq,
  id,
  label,
  settled: false,
})

export const allSlot = (seq: number, count: number, leftIds: string[]): UndoSlot => ({
  kind: 'all',
  seq,
  count,
  token: null,
  leftIds,
  settled: false,
})

/** count 0: "Mark all read" with nothing on screen to count, until the server answers. */
export function undoMessage(slot: UndoSlot): string {
  if (slot.kind === 'one') return `Marked as read: ${slot.label}`
  if (slot.count === 0) return 'Marked all as read'
  return `Marked ${plural(slot.count, 'donation', 'donations')} as read`
}

/** null when nothing to undo (none marked, or too many); a different slot is returned as is. */
export function settleAll(
  slot: UndoSlot | null,
  seq: number,
  result: { updated: number; undoToken: string | null },
): UndoSlot | null {
  if (slot?.kind !== 'all' || slot.seq !== seq) return slot
  if (!result.undoToken || result.updated === 0) return null
  return { ...slot, count: result.updated, token: result.undoToken, settled: true }
}

/** Failed: null (the row is already back). A different slot is returned as is. */
export function settleOne(slot: UndoSlot | null, id: string, ok: boolean): UndoSlot | null {
  if (slot?.kind !== 'one' || slot.id !== id || slot.settled) return slot
  return ok ? { ...slot, settled: true } : null
}

type KeyLike = {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  repeat?: boolean
}

/** Ctrl/Cmd+Z, not repeated, no Shift (redo) or Alt. */
export const isUndoShortcut = (e: KeyLike) =>
  e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat

/** No text entry: Ctrl+Z there is still the reader's undo. */
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

type TargetLike = { tagName?: string; type?: string; isContentEditable?: boolean } | null

/** Text field, select or contenteditable: Ctrl+Z belongs to it. */
export function isTypingTarget(target: TargetLike): boolean {
  if (!target) return false
  if (target.isContentEditable) return true
  const tag = target.tagName?.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has((target.type ?? 'text').toLowerCase())
}
