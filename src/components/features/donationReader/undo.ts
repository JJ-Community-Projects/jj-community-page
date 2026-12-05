/** "12 donations", "1 donation" (as format.ts's `plural`; kept here so this stays dependency-free). */
const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`

// The reader's one undo slot: the last own "mark as read" (a row ticked or clicked) or "Mark all
// read", offered back until the bar hides. Pure, no Solid.

export type UndoSlot =
  | {
      kind: 'one'
      /** Tells slots apart: a new mark replaces the slot (and restarts the bar's timer). */
      seq: number
      id: string
      /** "£25.00 from Example Donor" */
      label: string
      /** The server has the mark (the unmark can go out). */
      settled: boolean
    }
  | {
      kind: 'all'
      seq: number
      /** Donations marked: the reader's estimate until the server answers with its own count. */
      count: number
      /** From the server's answer; null while it is on its way. */
      token: string | null
      /** The rows it sent out of the page on screen (they get the enter animation back). */
      leftIds: string[]
      settled: boolean
    }

/** How long the bar stays (paused while hovered or focused). */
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

/** What the bar says ("Mark all read" with none on screen to count: until the server answers). */
export function undoMessage(slot: UndoSlot): string {
  if (slot.kind === 'one') return `Marked as read: ${slot.label}`
  if (slot.count === 0) return 'Marked all as read'
  return `Marked ${plural(slot.count, 'donation', 'donations')} as read`
}

/**
 * The server answered the slot's "Mark all read": the slot with its token and count, or null when
 * there is nothing to undo (nothing marked, or too many to undo). Another slot stays as it is.
 */
export function settleAll(
  slot: UndoSlot | null,
  seq: number,
  result: { updated: number; undoToken: string | null },
): UndoSlot | null {
  if (slot?.kind !== 'all' || slot.seq !== seq) return slot
  if (!result.undoToken || result.updated === 0) return null
  return { ...slot, count: result.updated, token: result.undoToken, settled: true }
}

/**
 * The server answered a single "mark as read" of `id`: the slot settled (`ok`) or gone (it failed:
 * the row is back already). A slot for another mark stays as it is.
 */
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

/** Ctrl+Z or Cmd+Z, not held down, without Shift (redo) or Alt. */
export const isUndoShortcut = (e: KeyLike) =>
  e.key.toLowerCase() === 'z' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && !e.repeat

/** Input types that take no text: Ctrl+Z there is still the reader's undo. */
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

/** Focus is in a text field, select or contenteditable: Ctrl+Z belongs to it. */
export function isTypingTarget(target: TargetLike): boolean {
  if (!target) return false
  if (target.isContentEditable) return true
  const tag = target.tagName?.toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  return tag === 'INPUT' && !NON_TEXT_INPUTS.has((target.type ?? 'text').toLowerCase())
}
