import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

// The DonationReaderCampaign object's own SQLite tables (one database per campaign object).
// Not the D1 schema: generated with `npm run drizzle:generate:donation-reader` into ./migrations,
// applied inside the object by storage.ts. Never import this from src/lib/db/schema.
//
// Property names are the column names: rows.ts and listQuery.ts work on raw snake_case rows,
// and `typeof donations.$inferSelect` is that row type.

export const donations = sqliteTable(
  'donations',
  {
    id: text().primaryKey(),
    legacy_id: integer(),
    campaign_id: text(),
    team_event_id: text(),
    amount_minor: integer().notNull(),
    currency: text().notNull(),
    amount_cmp_minor: integer().notNull(),
    donor_name: text().notNull(),
    donor_comment: text(),
    completed_at: text().notNull(),
    reward_ids: text(),
    poll_id: text(),
    poll_option_id: text(),
    target_id: text(),
    has_match: integer().notNull().default(0),
    sustained: integer().notNull().default(0),
    facts: text(),
    /** 1 when amount_cmp_minor was stored without an exchange rate (rate 1); fixed once one arrives. */
    fx_estimated: integer().notNull().default(0),
    /**
     * How current the stored fields are (normalized timestamp): a webhook's `meta.generated_at`,
     * or the REST fetch time minus REST_LAG_MS. An older source never overwrites a newer one.
     */
    source_at: text(),
    first_seen_at: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (t) => [
    index('donations_completed').on(t.completed_at, t.id),
    index('donations_amount').on(t.amount_cmp_minor, t.id),
    index('donations_fx_estimated').on(t.currency).where(sql`fx_estimated = 1`),
  ],
)

/** Read marks, shared by everyone reading the campaign: one per read donation. */
export const readMarks = sqliteTable('read_marks', {
  donation_id: text().primaryKey(),
  read_by_user_id: integer().notNull(),
  read_at: integer().notNull(),
})

/** Webhook delivery ids already stored (`meta.id`), pruned after a week. */
export const webhookEvents = sqliteTable('webhook_events', {
  meta_id: text().primaryKey(),
  received_at: integer().notNull(),
})

/** "Mark all read" batches that can still be undone (10 minutes). */
export const undoBatches = sqliteTable('undo_batches', {
  token: text().primaryKey(),
  user_id: integer().notNull(),
  /** JSON array of donation ids. */
  donation_ids: text().notNull(),
  read_at: integer().notNull(),
  created_at: integer().notNull(),
})

/** Key-value state: campaign info, task deadlines and failure counts (constants.ts `META`). */
export const meta = sqliteTable('meta', {
  k: text().primaryKey(),
  v: text(),
})
