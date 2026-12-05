import { and, asc, count, eq, lte, notExists, sql } from 'drizzle-orm'
import { z } from 'zod/v4'
import { MARK_READ_MAX, UNDO_TTL_MS } from './constants.ts'
import { donations, readMarks, undoBatches } from './db/schema.ts'
import type { CampaignDb, CampaignStore } from './storage.ts'

// Read marks, shared by everyone reading the campaign, and the undo batches of "Mark all read"
// (undoable for UNDO_TTL_MS by the user who made it). Storage only: the campaign object
// validates input with these schemas and publishes the events.

export const MarkReadInputSchema = z.object({
  donationIds: z.array(z.string().min(1).max(64)).max(MARK_READ_MAX),
  read: z.boolean(),
  userId: z.number().int(),
})

export const MarkAllReadInputSchema = z.object({
  userId: z.number().int(),
  upTo: z.iso.datetime({ offset: true }).optional(),
})

export const UndoMarkAllInputSchema = z.object({
  token: z.string().min(1).max(64),
  userId: z.number().int(),
})

export type MarkAllReadResult = {
  updated: number
  /** Undoes this "Mark all read" for 10 minutes (`undoMarkAll`); null when nothing was marked. */
  undoToken: string | null
}

export type UndoMarkAllResult = {
  updated: number
  /** Unknown, expired, already undone, or another user's token: nothing was changed. */
  expired?: true
}

/** Unread donations completed at or before `bound`. */
const unreadUpTo = (db: CampaignDb, bound: string) =>
  and(
    lte(donations.completed_at, bound),
    notExists(
      db
        .select({ id: readMarks.donation_id })
        .from(readMarks)
        .where(eq(readMarks.donation_id, donations.id)),
    ),
  )

/** Marks (or unmarks) `ids` read; unknown ids are skipped. Returns the ids that exist. */
export function setReadMarks(
  store: CampaignStore,
  ids: string[],
  read: boolean,
  userId: number,
  at: number,
): string[] {
  const db = store.db
  // One statement per id: a 200-id IN list would pass SQLite's bound-parameter limit
  return store.transaction(() => {
    const existing: string[] = []
    for (const id of ids) {
      const known = db.select({ id: donations.id }).from(donations).where(eq(donations.id, id)).get()
      if (!known) continue
      existing.push(id)
      if (read) {
        db.insert(readMarks)
          .values({ donation_id: id, read_by_user_id: userId, read_at: at })
          .onConflictDoUpdate({
            target: readMarks.donation_id,
            set: { read_by_user_id: userId, read_at: at },
          })
          .run()
      } else {
        db.delete(readMarks).where(eq(readMarks.donation_id, id)).run()
      }
    }
    return existing
  })
}

/**
 * Marks every unread donation completed at or before `bound` read, and keeps the ids it marked
 * as an undo batch unless there are more than `undoMaxIds` of them (then `undoToken` is null).
 */
export function markAllUnread(
  store: CampaignStore,
  userId: number,
  bound: string,
  at: number,
  undoMaxIds: number,
): MarkAllReadResult {
  const db = store.db
  return store.transaction((): MarkAllReadResult => {
    pruneUndoBatches(store, at)
    const n = db.select({ n: count() }).from(donations).where(unreadUpTo(db, bound)).get()?.n ?? 0
    if (n === 0) return { updated: 0, undoToken: null }
    const ids =
      n <= undoMaxIds
        ? db
            .select({ id: donations.id })
            .from(donations)
            .where(unreadUpTo(db, bound))
            .orderBy(asc(donations.completed_at), asc(donations.id))
            .all()
            .map((row) => row.id)
        : null
    db.insert(readMarks)
      .select(
        db
          .select({
            donation_id: donations.id,
            read_by_user_id: sql<number>`${userId}`.as('read_by_user_id'),
            read_at: sql<number>`${at}`.as('read_at'),
          })
          .from(donations)
          .where(unreadUpTo(db, bound)),
      )
      .run()
    if (!ids) return { updated: n, undoToken: null }
    const token = crypto.randomUUID()
    db.insert(undoBatches)
      .values({
        token,
        user_id: userId,
        donation_ids: JSON.stringify(ids),
        read_at: at,
        created_at: at,
      })
      .run()
    return { updated: n, undoToken: token }
  })
}

/**
 * Uses up the user's undo batch `token`: clears the read marks of its donations that still carry
 * the batch's mark (same user, same time), so a donation marked again since (by anyone) stays
 * read. Returns the ids it unmarked, or null for an unknown, expired or another user's token.
 */
export function takeUndoBatch(
  store: CampaignStore,
  token: string,
  userId: number,
  now: number,
): string[] | null {
  const db = store.db
  return store.transaction((): string[] | null => {
    pruneUndoBatches(store, now)
    const batch = db.select().from(undoBatches).where(eq(undoBatches.token, token)).get()
    // Another user's token leaves the batch to its owner
    if (!batch || batch.user_id !== userId) return null
    db.delete(undoBatches).where(eq(undoBatches.token, token)).run()
    // Still marked by this batch: the same user at the same time (in the batch's order)
    const byBatch = and(eq(readMarks.read_by_user_id, userId), eq(readMarks.read_at, batch.read_at))
    const marked = new Set(
      db
        .select({ id: readMarks.donation_id })
        .from(readMarks)
        .where(byBatch)
        .all()
        .map((row) => row.id),
    )
    const still = [...new Set(parseIds(batch.donation_ids))].filter((id) => marked.has(id))
    for (const id of still) {
      db.delete(readMarks).where(and(eq(readMarks.donation_id, id), byBatch)).run()
    }
    return still
  })
}

/** Drops undo batches 10 minutes old or older (on every write that reads or adds one). */
function pruneUndoBatches(store: CampaignStore, now: number) {
  store.db
    .delete(undoBatches)
    .where(lte(undoBatches.created_at, now - UNDO_TTL_MS))
    .run()
}

/** The ids an undo batch stored (a JSON array of strings); anything else reads as none. */
function parseIds(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
