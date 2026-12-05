import { eq, getTableColumns } from 'drizzle-orm'
import type { DonationRow, TiltifyDonationWire } from '../../lib/schema/donationReader.ts'
import { META, REST_LAG_MS } from './constants.ts'
import { donations, readMarks } from './db/schema.ts'
import { comparable, type Fx } from './fx.ts'
import {
  donationFields,
  fieldsDiffer,
  fromDbRow,
  parseAmount,
  timestampFromMs,
  type DonationListDbRow,
  type ParsedAmount,
} from './rows.ts'
import type { CampaignStore } from './storage.ts'

/** A Tiltify donation whose amount could be read. */
export type ParsedDonation = { d: TiltifyDonationWire; amount: ParsedAmount }

/** Where an upsert's data comes from: a webhook (with its generated_at) or a REST page. */
export type Source = { webhookGeneratedAt: string } | 'rest'

export type UpsertResult =
  | { stale: true }
  | { stale: false; isNew: boolean; changed: boolean; row: DonationRow | null }

/** The donations of a REST page whose amount can be read; the rest are skipped (logged by id). */
export function parseDonations(items: TiltifyDonationWire[]): ParsedDonation[] {
  const readable: ParsedDonation[] = []
  for (const d of items) {
    try {
      readable.push({ d, amount: parseAmount(d) })
    } catch {
      console.warn('[donation-reader] skipped a donation with an unreadable amount', d.id)
    }
  }
  return readable
}

/**
 * Insert or update one donation; `first_seen_at` is kept on an update. Every write records its
 * source time on the row (`source_at`, kept past the webhook_events prune), and data that is
 * not newer is skipped without touching any field (`stale`):
 * - a webhook whose `meta.generated_at` is not after the stored source time (an older delivery,
 *   or a replay of the same one after its `meta.id` was pruned);
 * - a REST page (source time = fetch time minus REST_LAG_MS) before the stored source time,
 *   i.e. while the row was written by a webhook within the last REST_LAG_MS.
 * Runs inside the caller's transaction (with the dedupe mark for webhooks). `withRow` also
 * returns the published row shape.
 */
export function upsertDonation(
  store: CampaignStore,
  { d, amount }: ParsedDonation,
  fx: Fx,
  now: number,
  source: Source,
  withRow: boolean,
): UpsertResult {
  const db = store.db
  const sourceAt =
    source === 'rest' ? timestampFromMs(now - REST_LAG_MS) : source.webhookGeneratedAt
  const existing = db.select().from(donations).where(eq(donations.id, d.id)).get()
  if (existing?.source_at) {
    const stale =
      source === 'rest' ? sourceAt < existing.source_at : sourceAt <= existing.source_at
    if (stale) return { stale: true }
  }

  const cmp = comparable(amount, fx)
  const fields = donationFields(d, amount, cmp.minor, cmp.estimated, now)
  // Still pending: keep the time we first stored it instead of moving it to "now"
  if (existing && !d.completed_at && !d.created_at) fields.completed_at = existing.completed_at
  const changed = !existing || fieldsDiffer(existing, fields)
  if (!existing) {
    db.insert(donations)
      .values({ ...fields, source_at: sourceAt, first_seen_at: now, updated_at: now })
      .run()
  } else if (changed) {
    db.update(donations)
      .set({ ...fields, source_at: sourceAt, updated_at: now })
      .where(eq(donations.id, d.id))
      .run()
  } else {
    db.update(donations).set({ source_at: sourceAt }).where(eq(donations.id, d.id)).run()
  }
  const row = withRow && changed ? fromDbRow(listRow(store, d.id), store.get(META.campaignId)) : null
  return { stale: false, isNew: !existing, changed, row }
}

/** One stored donation joined with its read mark (the row shape `fromDbRow` publishes). */
function listRow(store: CampaignStore, id: string): DonationListDbRow {
  const row = store.db
    .select({
      ...getTableColumns(donations),
      read_by: readMarks.read_by_user_id,
      read_at: readMarks.read_at,
    })
    .from(donations)
    .leftJoin(readMarks, eq(readMarks.donation_id, donations.id))
    .where(eq(donations.id, id))
    .get()
  if (!row) throw new Error(`donation ${id} not stored`)
  return row
}
