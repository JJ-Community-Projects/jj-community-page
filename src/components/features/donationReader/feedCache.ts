import type { DonationRow } from '../../../lib/schema/donationReader.ts'
import { normalizeTimestamp } from './matchesFilter.ts'

// Edits of one cached page of the donation list for the live feed. Pure: each returns new data,
// or the same object when nothing changed. `total` is the server's count of rows matching the
// page's filter; rows that leave the filter take it down, new ones put it up.

export type ListData = { items: DonationRow[]; nextCursor: string | null; total: number }

const mapRows = (data: ListData, fn: (row: DonationRow) => DonationRow): ListData => {
  let changed = false
  const items = data.items.map((row) => {
    const next = fn(row)
    if (next !== row) changed = true
    return next
  })
  return changed ? { ...data, items } : data
}

export const hasRow = (data: ListData, id: string) => data.items.some((row) => row.id === id)

/** Replaces the row with the same id (an edit, e.g. moderation renamed the donor). */
export const replaceRow = (data: ListData, row: DonationRow): ListData =>
  mapRows(data, (old) => (old.id === row.id ? row : old))

/** `total` moved by `delta` (never below 0); the rows stay as they are. */
export const addTotal = (data: ListData, delta: number): ListData =>
  delta === 0 ? data : { ...data, total: Math.max(0, data.total + delta) }

/**
 * Drops the rows with these ids (read rows of an unread-only list, a row that left the filter);
 * `total` goes down by the rows it dropped.
 */
export function removeRows(data: ListData, ids: Iterable<string>): ListData {
  const drop = new Set(ids)
  if (drop.size === 0) return data
  const items = data.items.filter((row) => !drop.has(row.id))
  if (items.length === data.items.length) return data
  return { ...data, items, total: Math.max(0, data.total - (data.items.length - items.length)) }
}

/** Drops the row with this id (an edit that no longer matches the list's filter). */
export const removeRow = (data: ListData, id: string): ListData => removeRows(data, [id])

/**
 * The rows that were unread in `before` and are read in `after` (the same page after
 * `applyRead` or `applyReadAll`), in list order.
 */
export function newlyReadIds(before: ListData, after: ListData): string[] {
  if (before === after) return []
  const wasUnread = new Set(
    before.items.filter((row) => row.readBy === null).map((row) => row.id),
  )
  return after.items
    .filter((row) => row.readBy !== null && wasUnread.has(row.id))
    .map((row) => row.id)
}

/** The unread rows "Mark all read" up to `upTo` (inclusive) marks, in list order. */
export function readAllIds(rows: readonly DonationRow[], upTo: string): string[] {
  const bound = normalizeTimestamp(upTo)
  if (!bound) return []
  return rows
    .filter(
      (row) =>
        row.readBy === null &&
        (normalizeTimestamp(row.completedAt) ?? row.completedAt) <= bound,
    )
    .map((row) => row.id)
}

/** Newest first: completed_at, then id, both descending (the server's order). */
const newerThan = (a: DonationRow, b: DonationRow) => {
  const ak = normalizeTimestamp(a.completedAt) ?? a.completedAt
  const bk = normalizeTimestamp(b.completedAt) ?? b.completedAt
  return ak > bk || (ak === bk && a.id > b.id)
}

/**
 * A new donation on the first page of a list sorted `newest`: put at its place among the rows
 * (usually the top; a late completion lands lower) and the row pushed past `pageSize` dropped off
 * the end (it is page 2's now). A row older than every row on the page belongs to a later page
 * and isn't placed, unless the page holds the whole list. `total` counts it either way. An id already on the page is replaced instead.
 */
export function insertNewest(data: ListData, row: DonationRow, pageSize: number): ListData {
  if (hasRow(data, row.id)) return replaceRow(data, row)
  const at = data.items.findIndex((old) => newerThan(row, old))
  let items = data.items
  if (at !== -1) items = [...items.slice(0, at), row, ...items.slice(at)]
  // At the end only when this page holds the whole list (a short page after rows left doesn't)
  else if (items.length < pageSize && items.length >= data.total) items = [...items, row]
  if (items.length > pageSize) items = items.slice(0, pageSize)
  return { ...data, items, total: data.total + 1 }
}

/** A read mark set or cleared on some rows. */
export function applyRead(
  data: ListData,
  ids: readonly string[],
  read: boolean,
  by: number,
  at: number,
): ListData {
  const set = new Set(ids)
  return mapRows(data, (row) => {
    if (!set.has(row.id)) return row
    if (read) {
      return row.readBy === by && row.readAt === at
        ? row
        : { ...row, readBy: by, readAt: at }
    }
    return row.readBy === null && row.readAt === null
      ? row
      : { ...row, readBy: null, readAt: null }
  })
}

/** "Mark all read" up to a completed_at bound (inclusive): unread rows at or before it. */
export function applyReadAll(
  data: ListData,
  upTo: string,
  by: number,
  at: number,
): ListData {
  const bound = normalizeTimestamp(upTo)
  if (!bound) return data
  return mapRows(data, (row) => {
    if (row.readBy !== null) return row
    const completed = normalizeTimestamp(row.completedAt) ?? row.completedAt
    return completed <= bound ? { ...row, readBy: by, readAt: at } : row
  })
}

/** The newest completed_at among the rows (the "Mark all read" bound), whatever the sort. */
export function newestCompletedAt(rows: readonly DonationRow[]): string | null {
  let best: string | null = null
  let bestKey = ''
  for (const row of rows) {
    const key = normalizeTimestamp(row.completedAt) ?? row.completedAt
    if (best === null || key > bestKey) {
      best = row.completedAt
      bestKey = key
    }
  }
  return best
}
