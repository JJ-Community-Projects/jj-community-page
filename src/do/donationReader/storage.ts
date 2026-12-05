import { count, eq, lt, max, sql } from 'drizzle-orm'
import { drizzle, type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite'
import { migrate } from 'drizzle-orm/durable-sqlite/migrator'
import type { CampaignKind } from './campaignKind.ts'
import { HOUR, META, WEBHOOK_EVENT_TTL_MS, type MetaKey, type Task } from './constants.ts'
import migrations from './db/migrations/migrations.js'
import * as schema from './db/schema.ts'
import { donations, meta, readMarks, webhookEvents } from './db/schema.ts'

export type CampaignDb = DrizzleSqliteDODatabase<typeof schema>

const deadlineKey = (task: Task) => `alarm:${task}`
const failuresKey = (task: Task) => `fail:${task}`

/**
 * The campaign object's SQLite storage: the Drizzle database (db/schema.ts), its migrations, the
 * `meta` key-value table (campaign info, task deadlines, failure counts) and the small queries
 * several parts of the object need. No business rules.
 *
 * Nothing is created before the first open (`ensureSchema()`); an object that has tables gets
 * new migrations when it wakes (`migrateIfCreated()`, from the constructor).
 */
export class CampaignStore {
  readonly db: CampaignDb
  /** Whether our tables exist (cached once seen; reset by `forget()` after a purge). */
  private schemaReady = false
  private lastWebhookPrune = 0

  constructor(readonly storage: DurableObjectStorage) {
    this.db = drizzle(storage, { schema })
  }

  /** Raw SQL on the same database (dynamic list queries, listQuery.ts). */
  get sql(): SqlStorage {
    return this.storage.sql
  }

  transaction<T>(fn: () => T): T {
    return this.storage.transactionSync(fn)
  }

  // -------------------------------------------------------------------------------------------
  // Tables

  /**
   * Whether our tables exist, without creating anything. Checks our own `meta` table: the
   * iterator base class keeps a table of its own in every object, opened or not.
   */
  hasSchema(): boolean {
    if (!this.schemaReady) {
      this.schemaReady =
        this.sql
          .exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
          .toArray().length > 0
    }
    return this.schemaReady
  }

  /** The first open: creates the tables (all migrations, in one transaction). */
  async ensureSchema() {
    if (!this.hasSchema()) await this.migrate()
  }

  /** On wake: brings an object opened under an older schema up to date. Creates nothing new. */
  async migrateIfCreated() {
    if (this.hasSchema()) await this.migrate()
  }

  /**
   * Applies the migrations not applied yet. On failure Drizzle rolls back cleanly but rethrows
   * only "Rollback" (the statement's own error is lost): the log at least says it was the schema.
   */
  private async migrate() {
    try {
      await migrate(this.db, migrations)
    } catch (error) {
      console.error('[donation-reader] schema migration failed (rolled back)', String(error))
      throw error
    }
    this.schemaReady = true
  }

  /** After `deleteAll()`: the tables are gone and come back only with the next open(). */
  forget() {
    this.schemaReady = false
  }

  // -------------------------------------------------------------------------------------------
  // meta

  get(key: MetaKey): string | null {
    return this.getRaw(key)
  }

  set(key: MetaKey, value: string | number | null) {
    this.setRaw(key, value)
  }

  getDeadline(task: Task): number | null {
    const value = this.getRaw(deadlineKey(task))
    if (value === null) return null
    const at = Number(value)
    return Number.isFinite(at) ? at : null
  }

  setDeadline(task: Task, at: number | null) {
    this.setRaw(deadlineKey(task), at)
  }

  /** Sets the deadline unless one is set already; returns the deadline now in effect. */
  setDeadlineIfUnset(task: Task, at: number): number {
    const existing = this.getDeadline(task)
    if (existing !== null) return existing
    this.setDeadline(task, at)
    return at
  }

  /** Consecutive failures of a task (for its back-off). */
  failures(task: Task): number {
    return Number(this.getRaw(failuresKey(task)) ?? 0)
  }

  setFailures(task: Task, failures: number | null) {
    this.setRaw(failuresKey(task), failures)
  }

  private getRaw(key: string): string | null {
    return this.db.select({ v: meta.v }).from(meta).where(eq(meta.k, key)).get()?.v ?? null
  }

  private setRaw(key: string, value: string | number | null) {
    if (value === null) {
      this.db.delete(meta).where(eq(meta.k, key)).run()
      return
    }
    const v = String(value)
    this.db.insert(meta).values({ k: key, v }).onConflictDoUpdate({ target: meta.k, set: { v } }).run()
  }

  // -------------------------------------------------------------------------------------------
  // Campaign

  /** Opened at least once (and not purged since). Creates nothing. */
  isOpened(): boolean {
    return this.hasSchema() && this.get(META.campaignId) !== null
  }

  requireCampaignId(): string {
    const id = this.get(META.campaignId)
    if (!id) throw new Error('DonationReaderCampaign: not opened')
    return id
  }

  kind(): CampaignKind {
    return this.get(META.kind) === 'team' ? 'team' : 'campaign'
  }

  // -------------------------------------------------------------------------------------------
  // Donations

  storedCount(): number {
    return this.db.select({ n: count() }).from(donations).get()?.n ?? 0
  }

  /**
   * Counts over every stored donation: all, completed at or after `since` (a normalized
   * timestamp), and read (with a read mark). One query.
   */
  counts(since: string): { total: number; since: number; read: number } {
    const row = this.db
      .select({
        total: count(),
        since: sql<number>`COALESCE(SUM(CASE WHEN ${donations.completed_at} >= ${since} THEN 1 ELSE 0 END), 0)`,
        read: count(readMarks.donation_id),
      })
      .from(donations)
      .leftJoin(readMarks, eq(readMarks.donation_id, donations.id))
      .get()
    return { total: row?.total ?? 0, since: row?.since ?? 0, read: row?.read ?? 0 }
  }

  newestCompletedAt(): string | null {
    return this.db.select({ newest: max(donations.completed_at) }).from(donations).get()?.newest ?? null
  }

  /** Whether any row is stored without an exchange rate (amount compared unconverted). */
  hasEstimated(): boolean {
    return (
      this.db
        .select({ id: donations.id })
        .from(donations)
        .where(eq(donations.fx_estimated, 1))
        .limit(1)
        .get() !== undefined
    )
  }

  estimatedCurrencies(): string[] {
    return this.db
      .selectDistinct({ currency: donations.currency })
      .from(donations)
      .where(eq(donations.fx_estimated, 1))
      .all()
      .map((r) => r.currency)
  }

  // -------------------------------------------------------------------------------------------
  // Webhook dedupe

  isDuplicate(metaId: string): boolean {
    return (
      this.db
        .select({ id: webhookEvents.meta_id })
        .from(webhookEvents)
        .where(eq(webhookEvents.meta_id, metaId))
        .get() !== undefined
    )
  }

  markWebhookSeen(metaId: string, now: number) {
    this.db.insert(webhookEvents).values({ meta_id: metaId, received_at: now }).run()
  }

  /** Forgets delivery ids older than WEBHOOK_EVENT_TTL_MS, at most once an hour. */
  pruneWebhookEvents(now: number) {
    if (now - this.lastWebhookPrune < HOUR) return
    this.lastWebhookPrune = now
    this.db
      .delete(webhookEvents)
      .where(lt(webhookEvents.received_at, now - WEBHOOK_EVENT_TTL_MS))
      .run()
  }
}
