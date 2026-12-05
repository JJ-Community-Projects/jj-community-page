import { onError } from '@orpc/client'
import { DurableIteratorObject } from '@orpc/experimental-durable-iterator/durable-object'
import { z } from 'zod/v4'
import { loggableError } from '../../lib/db/loggableError.ts'
import { fetchLatestRates } from '../../lib/external-apis/frankfurter.ts'
import {
  activateEndpoint,
  deleteSubscription,
  getFact,
  isQuotaLow,
  listFactDonations,
  putSubscription,
  TiltifyHttpError,
} from '../../lib/external-apis/tiltify/index.ts'
import {
  DonationListQuerySchema,
  TiltifyWebhookEnvelopeSchema,
  type DonationListPage,
  type DonationListQuery,
  type DonationReaderEvent,
  type DonationReaderStatus,
  type DonationRow,
  type TiltifyDonationWire,
  type TiltifyFactWire,
  type TiltifyWebhookEnvelope,
} from '../../lib/schema/donationReader.ts'
import { TiltifyAPI } from '../../lib/TiltifyAPI.ts'
import { chunk } from '../utils/chunk.ts'
import { buildCountSql, buildListSql, encodeCursor, INVALID_CURSOR } from './listQuery.ts'
import {
  convertMinor,
  DONATION_FIELD_NAMES,
  donationFields,
  fieldsDiffer,
  fromDbRow,
  fxFactor,
  normalizeTimestamp,
  parseAmount,
  timestampFromMs,
  timestampMs,
  type DonationDbRow,
  type DonationListDbRow,
  type ParsedAmount,
} from './rows.ts'

// One campaign's donation reader (personal or team campaign). Keyed by the channel string
// `donations:<campaignId>` (channels.ts), so the WebSocket upgrade, the webhook route and the
// oRPC procedures all reach the same object.
//
// - Live donations come from a Tiltify webhook subscription (`ingestWebhook`). REST only fills
//   history (backfill on the first open), the gap since the last open (gap-fill) and, while a
//   reader is connected, a slow reconcile that catches webhooks Tiltify failed to deliver.
// - The subscription is made by the first `open()` (or a reader reconnecting) and deleted 15
//   minutes after the last reader left. A campaign retired and unopened for 30 days is deleted.
// - Read marks are shared by everyone reading the campaign and pushed on the channel. A "Mark all
//   read" can be undone by the user who made it for 10 minutes (`undo_batches`).
// - One Durable Object alarm, multiplexed: each task keeps its deadline in `meta`
//   (`alarm:<task>`), the alarm is set to the earliest one and runs every task that is due.
// - Nothing is stored before the first `open()`: the tables are created there.
//
// Never logs donor names, comments or tokens: campaign and donation ids, statuses and counts only.

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Most donations a backfill stores (huge Jingle Jam campaigns opened by an admin). */
export const BACKFILL_CAP = 20_000
/** Tiltify pages (of 100) per backfill alarm run. */
export const BACKFILL_PAGES_PER_RUN = 5
/** Tiltify pages per gap-fill alarm run; a longer chain continues on the next run. */
export const GAPFILL_PAGES_PER_RUN = 20
const STEP_MS = SECOND
/** Gap-fill re-reads this far back from the newest stored donation (late completions, edits). */
export const GAPFILL_OVERLAP_MS = 10 * MINUTE
/**
 * How far REST may lag behind webhooks: a REST row counts as current as of fetch time minus
 * this, so it never overwrites a webhook edit generated within that window.
 */
export const REST_LAG_MS = 10 * MINUTE
export const RECONCILE_EVERY_MS = 2 * MINUTE
export const UNSUBSCRIBE_AFTER_MS = 15 * MINUTE
export const RETENTION_IDLE_MS = 30 * DAY
const RETENTION_RECHECK_MS = 7 * DAY
export const QUOTA_PAUSE_MS = 15 * MINUTE
/** A running task's deadline is pushed this far out, so an eviction mid-task re-runs it. */
export const TASK_LEASE_MS = 5 * MINUTE
const RETRY_BASE_MS = 30 * SECOND
const RETRY_MAX_MS = 10 * MINUTE
/** Tiltify deactivates an endpoint after about an hour of failed deliveries. */
const ACTIVATE_EVERY_MS = HOUR
const FX_TTL_MS = 12 * HOUR
const FX_RETRY_MS = 10 * MINUTE
const WEBHOOK_EVENT_TTL_MS = 7 * DAY
const MARK_READ_MAX = 200
/** How long "Mark all read" can be undone. */
export const UNDO_TTL_MS = 10 * MINUTE
/**
 * Most ids an undo batch keeps (the backfill cap): a "Mark all read" that marks more can't be
 * undone (no batch, `undoToken: null`).
 */
export const UNDO_MAX_IDS = BACKFILL_CAP
/** Ids per `read` event an undo publishes. */
export const UNDO_EVENT_CHUNK = 500

export const DIRECT_DONATION_EVENT = 'public:direct:donation_updated'
export const INDIRECT_DONATION_EVENT = 'public:indirect:donation_updated'

/** Alarm tasks, in the order a due alarm runs them (campaign info before anything that needs it). */
const TASKS = ['subscribe', 'backfill', 'gapfill', 'reconcile', 'unsubscribe', 'retention'] as const
type Task = (typeof TASKS)[number]

type CampaignKind = 'campaign' | 'team'

/** `meta` keys besides `alarm:<task>` and `fail:<task>`. */
const META = {
  campaignId: 'campaign_id',
  kind: 'kind',
  kindHint: 'kind_hint',
  name: 'name',
  currency: 'currency',
  status: 'status',
  infoAt: 'info_at',
  openedAt: 'opened_at',
  lastOpenedAt: 'last_opened_at',
  backfillCursor: 'backfill:cursor',
  backfillDone: 'backfill:done',
  backfillCapped: 'backfill:capped',
  gapfillBound: 'gapfill:completed_after',
  gapfillCursor: 'gapfill:cursor',
  /** null (none), 'pending' (PUT sent, answer not seen) or 'subscribed'. */
  subState: 'sub:state',
  subTypes: 'sub:types',
  activatedAt: 'activated_at',
  fxRates: 'fx:rates',
  fxFailedAt: 'fx:failed_at',
  syncError: 'error:sync',
  subscribeError: 'error:subscribe',
} as const

/** Until when (epoch ms) the last Tiltify answer reported a low hourly quota. */
const QUOTA_LOW_UNTIL = 'quota:low_until'

const deadlineKey = (task: Task) => `alarm:${task}`
const failuresKey = (task: Task) => `fail:${task}`

/** Tiltify's hourly quota is nearly used up (shared with the rest of the site): pause. */
class QuotaLowError extends Error {
  constructor() {
    super('Tiltify quota low')
    this.name = 'QuotaLowError'
  }
}

const OpenInputSchema = z.object({
  campaignId: z.string().min(1).max(64),
  kind: z.enum(['campaign', 'team']).optional(),
})

const MarkReadInputSchema = z.object({
  donationIds: z.array(z.string().min(1).max(64)).max(MARK_READ_MAX),
  read: z.boolean(),
  userId: z.number().int(),
})

const MarkAllReadInputSchema = z.object({
  userId: z.number().int(),
  upTo: z.iso.datetime({ offset: true }).optional(),
})

const UndoMarkAllInputSchema = z.object({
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

export type IngestResult = {
  stored: boolean
  duplicate: boolean
  /**
   * `not-open`: nobody opened this campaign (nothing stored); `invalid`: unreadable payload;
   * `stale`: older than what is stored (its `meta.id` is still recorded as seen).
   */
  reason?: 'not-open' | 'invalid' | 'stale'
}

type Fx = { base: string | null; rates: Record<string, number> }
/** Where an upsert's data comes from: a webhook (with its generated_at) or a REST page. */
type Source = { webhookGeneratedAt: string } | 'rest'
type UpsertResult =
  | { stale: true }
  | { stale: false; isNew: boolean; changed: boolean; row: DonationRow | null }

/** A team campaign: Tiltify's own usage type when present, else a team owner and no user. */
export function factKind(fact: TiltifyFactWire): CampaignKind {
  const usage = fact.usage_type
  if (usage === 'team_campaign' || usage === 'team_event') return 'team'
  if (usage) return 'campaign'
  return fact.team && !fact.user ? 'team' : 'campaign'
}

export function subscriptionEventTypes(kind: CampaignKind): string[] {
  return kind === 'team'
    ? [DIRECT_DONATION_EVENT, INDIRECT_DONATION_EVENT]
    : [DIRECT_DONATION_EVENT]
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

const SELECT_ROW =
  'SELECT d.*, r.read_by_user_id AS read_by, r.read_at AS read_at FROM donations d LEFT JOIN read_marks r ON r.donation_id = d.id WHERE d.id = ?'

export class DonationReaderCampaign extends DurableIteratorObject<DonationReaderEvent> {
  /**
   * Limits and the webhook endpoint id, per instance so tests can shrink or unset them.
   * `endpointId` undefined = from the environment, null = none (REST only).
   */
  tuning: {
    backfillCap: number
    backfillPagesPerRun: number
    gapfillPagesPerRun: number
    undoMaxIds: number
    undoEventChunk: number
    endpointId?: string | null
  } = {
    backfillCap: BACKFILL_CAP,
    backfillPagesPerRun: BACKFILL_PAGES_PER_RUN,
    gapfillPagesPerRun: GAPFILL_PAGES_PER_RUN,
    undoMaxIds: UNDO_MAX_IDS,
    undoEventChunk: UNDO_EVENT_CHUNK,
  }

  /** Counts opens and (re)subscribing sockets, so a slow task can see a reader came back. */
  private openGeneration = 0
  private lastWebhookPrune = 0
  /** Whether our tables exist (cached once seen; reset by the retention purge). */
  private schemaReady = false
  /** Whether `undo_batches` exists (objects opened before it was added get it on first use). */
  private undoTableReady = false
  /** Set by the retention purge so the running alarm stops and touches nothing more. */
  private purged = false

  constructor(state: DurableObjectState<{}>, env: Env) {
    // DEI calls onSubscribed for every socket that subscribes, including a reconnect with an
    // old token that never went through open()
    let self: DonationReaderCampaign | undefined
    super(state, env, {
      signingKey: env.ORPC_DEI_SIGNING_KEY,
      resumeRetentionSeconds: 60,
      interceptors: [onError((e) => console.error(loggableError(e)))],
      onSubscribed: () => self?.readerJoined(),
    })
    self = this
  }

  // -------------------------------------------------------------------------------------------
  // RPC

  /**
   * A reader is about to subscribe (called by the oRPC procedure before it hands out the
   * channel token). The first open creates the tables, loads the campaign and starts the
   * backfill; every open makes sure the webhook subscription exists, cancels a pending
   * unsubscribe and queues a gap-fill. Tiltify failures don't throw: they show as `retrying` and
   * are retried on the alarm.
   */
  async open(input: { campaignId: string; kind?: CampaignKind }): Promise<DonationReaderStatus> {
    const { campaignId, kind } = OpenInputSchema.parse(input)
    this.ensureSchema()
    const stored = this.getMeta(META.campaignId)
    if (stored !== null && stored !== campaignId) {
      throw new Error(`DonationReaderCampaign: opened for ${campaignId}, holds ${stored}`)
    }
    this.openGeneration++
    const now = Date.now()
    this.ctx.storage.transactionSync(() => {
      if (stored === null) {
        this.setMeta(META.campaignId, campaignId)
        this.setMeta(META.openedAt, now)
        this.setMeta(META.kind, kind ?? 'campaign')
      }
      if (kind) {
        this.setMeta(META.kind, kind)
        this.setMeta(META.kindHint, 1)
      }
      this.setMeta(META.lastOpenedAt, now)
      this.setDeadline('unsubscribe', null)
      this.setDeadline('retention', now + RETENTION_IDLE_MS)
      if (this.getDeadline('reconcile') === null) {
        this.setDeadline('reconcile', now + RECONCILE_EVERY_MS)
      }
      if (this.getMeta(META.backfillDone)) this.setDeadline('gapfill', now)
      else if (this.getDeadline('backfill') === null) this.setDeadline('backfill', now)
    })
    await this.syncCampaign(now)
    await this.scheduleAlarm()
    const status = this.buildStatus()
    this.publishStatus(status)
    return status
  }

  /**
   * One webhook delivery (already verified by the route). Deduped on `meta.id`; a new delivery
   * for a stored donation is an edit (`isNew: false`, `first_seen_at` kept); a delivery
   * generated before the stored data is `stale`. A campaign nobody opened stores nothing.
   */
  async ingestWebhook(envelope: TiltifyWebhookEnvelope): Promise<IngestResult> {
    if (!this.isOpened()) return { stored: false, duplicate: false, reason: 'not-open' }
    const parsed = TiltifyWebhookEnvelopeSchema.safeParse(envelope)
    if (!parsed.success) return { stored: false, duplicate: false, reason: 'invalid' }
    const { data, meta } = parsed.data
    // Defence in depth: a delivery routed to the wrong object names another campaign
    const own = this.requireCampaignId()
    const named = [
      meta.subscription_source_id,
      data.campaign_id,
      data.team_event_id,
      ...(data.facts ?? []).map((fact) => fact.id),
    ]
    if (!named.includes(own)) return { stored: false, duplicate: false, reason: 'invalid' }
    if (this.isDuplicate(meta.id)) return { stored: false, duplicate: true }

    let amount: ParsedAmount
    try {
      amount = parseAmount(data)
    } catch {
      console.warn('[donation-reader] webhook donation with an unreadable amount', data.id)
      return { stored: false, duplicate: false, reason: 'invalid' }
    }
    const estimatedBefore = this.hasEstimated()
    const fx = await this.ratesFor([amount.currency])

    const now = Date.now()
    const generatedAt = normalizeTimestamp(meta.generated_at) ?? timestampFromMs(now)
    // Dedupe mark and upsert together: a failed upsert must not turn Tiltify's retry into a
    // "duplicate". Re-checked inside: a retention purge may have run during the await.
    const result = this.ctx.storage.transactionSync(() => {
      if (!this.isOpened()) return 'not-open' as const
      if (this.isDuplicate(meta.id)) return 'duplicate' as const
      this.sql.exec(
        'INSERT INTO webhook_events (meta_id, received_at) VALUES (?, ?)',
        meta.id,
        now,
      )
      return this.upsert(data, amount, fx, now, { webhookGeneratedAt: generatedAt }, true)
    })
    if (result === 'not-open') return { stored: false, duplicate: false, reason: 'not-open' }
    if (result === 'duplicate') return { stored: false, duplicate: true }
    this.pruneWebhookEvents(now)
    if (result.stale) return { stored: false, duplicate: false, reason: 'stale' }
    if (result.changed && result.row) {
      this.publishEvent({ event: 'donation', donation: result.row, isNew: result.isNew })
    }
    if (this.hasEstimated() !== estimatedBefore) this.publishStatus()
    return { stored: true, duplicate: false }
  }

  /**
   * One page of donations: server-side filter and sort, numbered (`offset`) or keyset (`cursor`)
   * pagination, and `total`, the rows matching the filter. A cursor it can't read (or one made
   * for another sort) gives an empty page with `invalidCursor: true`; it is not thrown, since a
   * rejecting RPC method is reported as an error on the object's side.
   */
  async list(query: DonationListQuery = {}): Promise<DonationListPage> {
    const parsed = DonationListQuerySchema.parse(query)
    let built: ReturnType<typeof buildListSql>
    try {
      built = buildListSql(parsed, parsed.limit + 1)
    } catch (error) {
      if (error instanceof Error && error.message === INVALID_CURSOR) {
        return { items: [], nextCursor: null, total: 0, invalidCursor: true }
      }
      throw error
    }
    const { sql, params } = built
    if (!this.isOpened()) return { items: [], nextCursor: null, total: 0 }
    const rows = this.sql.exec<DonationListDbRow>(sql, ...params).toArray()
    const count = buildCountSql(parsed)
    const total = this.sql.exec<{ n: number }>(count.sql, ...count.params).one().n
    const more = rows.length > parsed.limit
    const page = more ? rows.slice(0, parsed.limit) : rows
    const own = this.getMeta(META.campaignId)
    return {
      items: page.map((row) => fromDbRow(row, own)),
      nextCursor: more ? encodeCursor(parsed.sort, page[page.length - 1]) : null,
      total,
    }
  }

  /** Marks (or unmarks) donations read for everyone on the campaign. Unknown ids are skipped. */
  async markRead(input: {
    donationIds: string[]
    read: boolean
    userId: number
  }): Promise<{ updated: number }> {
    const { donationIds, read, userId } = MarkReadInputSchema.parse(input)
    if (!this.isOpened()) return { updated: 0 }
    const at = Date.now()
    const ids = [...new Set(donationIds)]
    // One statement per id: a 200-id IN list would pass SQLite's bound-parameter limit
    const updated = this.ctx.storage.transactionSync(() => {
      const existing: string[] = []
      for (const id of ids) {
        if (this.sql.exec('SELECT 1 FROM donations WHERE id = ?', id).toArray().length === 0) {
          continue
        }
        existing.push(id)
        if (read) {
          this.sql.exec(
            'INSERT INTO read_marks (donation_id, read_by_user_id, read_at) VALUES (?, ?, ?) ON CONFLICT(donation_id) DO UPDATE SET read_by_user_id = excluded.read_by_user_id, read_at = excluded.read_at',
            id,
            userId,
            at,
          )
        } else {
          this.sql.exec('DELETE FROM read_marks WHERE donation_id = ?', id)
        }
      }
      return existing
    })
    if (updated.length > 0) {
      this.publishEvent({ event: 'read', donationIds: updated, read, by: userId, at })
    }
    return { updated: updated.length }
  }

  /**
   * Marks every unread donation completed at or before `upTo` (default: all stored) read. The ids
   * it marked are kept for 10 minutes as an undo batch (`undoMarkAll`), unless there are more than
   * `undoMaxIds` of them: then no batch is kept and `undoToken` is null (as when nothing was
   * marked).
   */
  async markAllRead(input: { userId: number; upTo?: string }): Promise<MarkAllReadResult> {
    const { userId, upTo } = MarkAllReadInputSchema.parse(input)
    if (!this.isOpened()) return { updated: 0, undoToken: null }
    const bound = upTo ? normalizeTimestamp(upTo) : this.newestCompletedAt()
    if (!bound) return { updated: 0, undoToken: null }
    this.ensureUndoTable()
    const at = Date.now()
    const unread =
      'FROM donations d WHERE d.completed_at <= ? AND NOT EXISTS (SELECT 1 FROM read_marks r WHERE r.donation_id = d.id)'
    const result = this.ctx.storage.transactionSync((): MarkAllReadResult => {
      this.pruneUndoBatches(at)
      const { n } = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n ${unread}`, bound).one()
      if (n === 0) return { updated: 0, undoToken: null }
      const ids =
        n <= this.tuning.undoMaxIds
          ? this.sql
              .exec<{ id: string }>(`SELECT d.id AS id ${unread} ORDER BY d.completed_at, d.id`, bound)
              .toArray()
              .map((row) => row.id)
          : null
      this.sql.exec(
        `INSERT INTO read_marks (donation_id, read_by_user_id, read_at) SELECT d.id, ?, ? ${unread}`,
        userId,
        at,
        bound,
      )
      if (!ids) return { updated: n, undoToken: null }
      const token = crypto.randomUUID()
      this.sql.exec(
        'INSERT INTO undo_batches (token, user_id, donation_ids, read_at, created_at) VALUES (?, ?, ?, ?, ?)',
        token,
        userId,
        JSON.stringify(ids),
        at,
        at,
      )
      return { updated: n, undoToken: token }
    })
    if (result.updated > 0) this.publishEvent({ event: 'readAll', upTo: bound, by: userId, at })
    return result
  }

  /**
   * Undoes the caller's own "Mark all read" (within 10 minutes): clears the read marks of the
   * batch's donations that still carry the batch's mark (same user, same time), so a donation
   * marked again since (by anyone) stays read. The batch is used up, and one `read` event per
   * `undoEventChunk` ids tells the readers. Unknown, expired or another user's token: `expired`,
   * nothing changed (a return value: a rejecting RPC method is reported as an error on the
   * object's side).
   */
  async undoMarkAll(input: { token: string; userId: number }): Promise<UndoMarkAllResult> {
    const parsed = UndoMarkAllInputSchema.safeParse(input)
    const expired: UndoMarkAllResult = { updated: 0, expired: true }
    if (!parsed.success || !this.isOpened() || !this.hasUndoTable()) return expired
    const { token, userId } = parsed.data
    const now = Date.now()
    const ids = this.ctx.storage.transactionSync((): string[] | null => {
      this.pruneUndoBatches(now)
      const batch = this.sql
        .exec<{ user_id: number; donation_ids: string; read_at: number }>(
          'SELECT user_id, donation_ids, read_at FROM undo_batches WHERE token = ?',
          token,
        )
        .toArray()[0]
      // Another user's token leaves the batch to its owner
      if (!batch || batch.user_id !== userId) return null
      this.sql.exec('DELETE FROM undo_batches WHERE token = ?', token)
      // Still marked by this batch: the same user at the same time (in the batch's order)
      const marked = new Set(
        this.sql
          .exec<{ donation_id: string }>(
            'SELECT donation_id FROM read_marks WHERE read_by_user_id = ? AND read_at = ?',
            userId,
            batch.read_at,
          )
          .toArray()
          .map((row) => row.donation_id),
      )
      const still = [...new Set(parseIds(batch.donation_ids))].filter((id) => marked.has(id))
      for (const id of still) {
        this.sql.exec(
          'DELETE FROM read_marks WHERE donation_id = ? AND read_by_user_id = ? AND read_at = ?',
          id,
          userId,
          batch.read_at,
        )
      }
      return still
    })
    if (!ids) return expired
    for (const part of chunk(ids, this.tuning.undoEventChunk)) {
      this.publishEvent({ event: 'read', donationIds: part, read: false, by: userId, at: now })
    }
    return { updated: ids.length }
  }

  async status(): Promise<DonationReaderStatus> {
    return this.buildStatus()
  }

  // -------------------------------------------------------------------------------------------
  // Durable Object events

  async alarm(): Promise<void> {
    if (!this.isOpened()) {
      await this.ctx.storage.deleteAlarm()
      return
    }
    for (const task of TASKS) {
      // Read fresh each time: an earlier task (or an RPC during its await) may move deadlines
      const due = this.getDeadline(task)
      if (due === null || due > Date.now()) continue
      // Lease instead of clearing: if the object is evicted during the task's Tiltify call,
      // the deadline (and the alarm) still bring it back. The task or retryLater replace it.
      const lease = Date.now() + TASK_LEASE_MS
      this.setDeadline(task, lease)
      await this.scheduleAlarm()
      try {
        await this.runTask(task)
        if (!this.purged && this.getDeadline(task) === lease) this.setDeadline(task, null)
      } catch (error) {
        if (!this.purged) this.retryLater(task, error)
      }
      if (this.purged) {
        this.purged = false
        return
      }
    }
    await this.scheduleAlarm()
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    await super.webSocketClose(ws, code, reason, wasClean)
    // Answer the client's close: this compatibility date has no automatic close reply
    try {
      ws.close(code, reason)
    } catch {
      // already closed, or a reserved code (1005/1006) that close() refuses
      try {
        ws.close()
      } catch {
        // already closed
      }
    }
    await this.readerLeft()
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    // the same DEI cleanup as a close
    await super.webSocketClose(ws, 1006, 'error', false)
    await this.readerLeft()
  }

  // -------------------------------------------------------------------------------------------
  // Alarm tasks

  private async runTask(task: Task): Promise<void> {
    switch (task) {
      case 'subscribe':
        // handles its own failures (retry deadline + status)
        return this.syncCampaign(Date.now())
      case 'backfill':
        return this.runBackfill()
      case 'gapfill':
        if (await this.runGapFill()) this.clearFailure('gapfill', META.syncError)
        return
      case 'reconcile':
        if (await this.runReconcile()) this.clearFailure('reconcile', META.syncError)
        return
      case 'unsubscribe':
        await this.runUnsubscribe()
        this.clearFailure('unsubscribe', null)
        return
      case 'retention':
        await this.runRetention()
        if (!this.purged) this.clearFailure('retention', null)
        return
    }
  }

  /**
   * Backfill and gap-fill need the campaign currency: until the campaign info is loaded, queue
   * its retry (the `subscribe` task) and come back right after it. True when waiting.
   */
  private waitForCampaignInfo(task: 'backfill' | 'gapfill'): boolean {
    if (this.getMeta(META.infoAt) !== null) return false
    let retryAt = this.getDeadline('subscribe')
    if (retryAt === null) {
      retryAt = Date.now()
      this.setDeadline('subscribe', retryAt)
    }
    this.setDeadline(task, retryAt + STEP_MS)
    return true
  }

  /**
   * Pages the whole cursor chain from the start, a few pages per run (Tiltify's order is
   * undocumented, so nothing is skipped), until Tiltify returns no next cursor. Rows are not
   * published one by one: readers refetch the list on the status events.
   */
  private async runBackfill(): Promise<void> {
    if (this.getMeta(META.backfillDone)) return
    if (this.waitForCampaignInfo('backfill')) return
    const campaignId = this.requireCampaignId()
    const token = await this.appToken()
    let cursor = this.getMeta(META.backfillCursor)
    for (let page = 0; page < this.tuning.backfillPagesPerRun; page++) {
      const result = await listFactDonations(token, campaignId, { after: cursor ?? undefined })
      this.clearFailure('backfill', META.syncError, false)
      await this.storeDonations(result.data, false)
      cursor = result.nextCursor
      this.setMeta(META.backfillCursor, cursor)
      const capped = cursor !== null && this.storedCount() >= this.tuning.backfillCap
      if (cursor === null || capped) {
        this.finishBackfill(capped)
        return
      }
      if (isQuotaLow(result.quota)) throw new QuotaLowError()
      if (page % 2 === 1) this.publishStatus()
    }
    this.setDeadline('backfill', Date.now() + STEP_MS)
    this.publishStatus()
  }

  private finishBackfill(capped: boolean) {
    this.ctx.storage.transactionSync(() => {
      this.setMeta(META.backfillDone, 1)
      this.setMeta(META.backfillCapped, capped ? 1 : null)
      this.setMeta(META.backfillCursor, null)
      this.setDeadline('backfill', null)
      this.setDeadline('gapfill', Date.now())
    })
    console.warn('[donation-reader] backfill done', this.getMeta(META.campaignId), {
      stored: this.storedCount(),
      capped,
    })
    this.publishStatus()
  }

  /**
   * Everything completed since the newest stored donation minus GAPFILL_OVERLAP_MS. The bound
   * and the cursor stay in `meta` until Tiltify returns no next cursor, so a chain longer than
   * one run continues on the next (never relying on REST order). New and changed rows go out as
   * `donation` events. False when it didn't run (backfill still going, campaign info missing).
   */
  private async runGapFill(): Promise<boolean> {
    if (!this.getMeta(META.backfillDone)) return false
    if (this.waitForCampaignInfo('gapfill')) return false
    const campaignId = this.requireCampaignId()
    // rows stored without a rate: try again for one
    if (this.hasEstimated()) await this.ratesFor([])
    let cursor = this.getMeta(META.gapfillCursor)
    let bound = this.getMeta(META.gapfillBound) ?? ''
    if (cursor === null) {
      const newest = this.newestCompletedAt()
      bound = newest ? new Date(timestampMs(newest) - GAPFILL_OVERLAP_MS).toISOString() : ''
      this.setMeta(META.gapfillBound, bound)
    }
    const token = await this.appToken()
    for (let page = 0; page < this.tuning.gapfillPagesPerRun; page++) {
      const result = await listFactDonations(token, campaignId, {
        completedAfter: bound || undefined,
        after: cursor ?? undefined,
      })
      await this.storeDonations(result.data, true)
      // Remember a low quota even on a one-page run: the 2-min reconcile reads it and pauses
      this.setMeta(QUOTA_LOW_UNTIL, isQuotaLow(result.quota) ? Date.now() + QUOTA_PAUSE_MS : null)
      if (result.nextCursor === null) {
        this.setMeta(META.gapfillCursor, null)
        this.setMeta(META.gapfillBound, null)
        return true
      }
      cursor = result.nextCursor
      this.setMeta(META.gapfillCursor, cursor)
      if (isQuotaLow(result.quota)) throw new QuotaLowError()
    }
    this.setDeadline('gapfill', Date.now() + STEP_MS)
    return true
  }

  /**
   * While a reader is connected: a slow gap-fill every RECONCILE_EVERY_MS (webhooks lost while
   * the endpoint was deactivated; the only live source in REST-only mode). With nobody
   * connected it stops, and queues the unsubscribe if nothing else did (a reader that took a
   * token but never connected, or a socket that ended without a close event).
   */
  private async runReconcile(): Promise<boolean> {
    if (this.openSocketCount() === 0) {
      if (this.getDeadline('unsubscribe') === null) {
        this.setDeadline('unsubscribe', Date.now() + UNSUBSCRIBE_AFTER_MS)
      }
      return false
    }
    this.setDeadline('reconcile', Date.now() + RECONCILE_EVERY_MS)
    // Tiltify's quota is shared with the rest of the site: skip this round while it is low
    if (Number(this.getMeta(QUOTA_LOW_UNTIL) ?? 0) > Date.now()) return false
    if (
      this.endpointId() &&
      this.getMeta(META.subState) !== 'subscribed' &&
      this.getDeadline('subscribe') === null
    ) {
      await this.syncCampaign(Date.now())
    }
    return this.runGapFill()
  }

  /** The last reader left UNSUBSCRIBE_AFTER_MS ago: delete the Tiltify subscription. */
  private async runUnsubscribe(): Promise<void> {
    if (this.openSocketCount() > 0) {
      // a reader is back: keep reconciling for it
      if (this.getDeadline('reconcile') === null) {
        this.setDeadline('reconcile', Date.now() + RECONCILE_EVERY_MS)
      }
      return
    }
    const generation = this.openGeneration
    this.setDeadline('reconcile', null)
    const endpointId = this.endpointId()
    const hadSubscription = this.mayHaveSubscription()
    if (endpointId && hadSubscription) {
      // also after a PUT whose answer was lost ('pending'); a 404 counts as success
      await deleteSubscription(await this.webhookToken(), endpointId, this.requireCampaignId())
    }
    this.ctx.storage.transactionSync(() => {
      this.setMeta(META.subState, null)
      this.setMeta(META.subTypes, null)
      this.setDeadline('subscribe', null)
      // nobody is reading: a failing PUT is no longer "retrying"
      this.setMeta(META.subscribeError, null)
      this.setMeta(failuresKey('subscribe'), null)
      // A reader opened or reconnected while the DELETE was in flight: subscribe again
      if (this.readerReturned(generation)) this.setDeadline('subscribe', Date.now())
    })
    if (hadSubscription) this.publishStatus()
  }

  /**
   * Re-armed by every open to last open + RETENTION_IDLE_MS. Deletes everything once the
   * campaign is retired (or gone) and nobody opened it since; otherwise checks again later.
   * Aborts if a reader shows up during its Tiltify calls.
   */
  private async runRetention(): Promise<void> {
    const now = Date.now()
    const lastOpened = Number(this.getMeta(META.lastOpenedAt) ?? 0)
    if (now - lastOpened < RETENTION_IDLE_MS) {
      this.setDeadline('retention', lastOpened + RETENTION_IDLE_MS)
      return
    }
    const generation = this.openGeneration
    if (this.readerReturned(generation)) {
      this.setDeadline('retention', now + RETENTION_RECHECK_MS)
      return
    }
    const campaignId = this.requireCampaignId()
    const fact = await getFact(await this.appToken(), campaignId)
    if (this.readerReturned(generation)) {
      this.setDeadline('retention', Date.now() + RETENTION_RECHECK_MS)
      return
    }
    if (fact && fact.status !== 'retired') {
      this.setMeta(META.status, fact.status)
      this.setDeadline('retention', now + RETENTION_RECHECK_MS)
      return
    }
    const endpointId = this.endpointId()
    if (endpointId && this.mayHaveSubscription()) {
      await deleteSubscription(await this.webhookToken(), endpointId, campaignId)
      this.setMeta(META.subState, null)
      this.setMeta(META.subTypes, null)
    }
    if (this.readerReturned(generation)) {
      this.setDeadline('subscribe', Date.now())
      this.setDeadline('retention', Date.now() + RETENTION_RECHECK_MS)
      return
    }
    console.warn('[donation-reader] retention: deleting campaign data', campaignId, {
      stored: this.storedCount(),
      status: fact?.status ?? 'gone',
    })
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    // deleteAll drops the tables too; they come back only with the next open()
    this.schemaReady = false
    this.undoTableReady = false
    this.purged = true
  }

  /** A task failed: back off (or honour Retry-After / the quota pause) and say so in status. */
  private retryLater(task: Task, error: unknown) {
    const failures = Number(this.getMeta(failuresKey(task)) ?? 0) + 1
    let delay: number
    let detail: string
    if (error instanceof QuotaLowError) {
      delay = QUOTA_PAUSE_MS
      detail = 'quota'
    } else if (error instanceof TiltifyHttpError && error.retryAfterMs !== null) {
      delay = Math.max(error.retryAfterMs, SECOND)
      detail = error.status === 429 ? 'rate-limited' : 'tiltify-error'
    } else {
      delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(failures - 1, 10))
      detail = 'tiltify-error'
    }
    const campaignId = this.getMeta(META.campaignId)
    if (error instanceof QuotaLowError) {
      console.warn(`[donation-reader] ${task} paused, Tiltify quota low`, campaignId)
    } else {
      console.error(
        `[donation-reader] ${task} failed, retry in ${delay} ms`,
        campaignId,
        loggableError(error),
      )
    }
    const errorKey = this.errorKeyFor(task)
    this.ctx.storage.transactionSync(() => {
      this.setMeta(failuresKey(task), failures)
      this.setDeadline(task, Date.now() + delay)
      if (errorKey) this.setMeta(errorKey, detail)
    })
    if (errorKey) this.publishStatus()
  }

  private errorKeyFor(task: Task): string | null {
    if (task === 'subscribe') return META.subscribeError
    if (task === 'backfill' || task === 'gapfill' || task === 'reconcile') return META.syncError
    return null
  }

  /** A task succeeded: reset its back-off and clear its status error (publishing the change). */
  private clearFailure(task: Task, errorKey: string | null, publish = true) {
    this.setMeta(failuresKey(task), null)
    if (errorKey && this.getMeta(errorKey) !== null) {
      this.setMeta(errorKey, null)
      if (publish) this.publishStatus()
    }
  }

  /** Earliest deadline -> the one Durable Object alarm (or none). */
  private async scheduleAlarm(): Promise<void> {
    const deadlines = TASKS.map((task) => this.getDeadline(task)).filter(
      (d): d is number => d !== null,
    )
    if (deadlines.length === 0) await this.ctx.storage.deleteAlarm()
    else await this.ctx.storage.setAlarm(Math.min(...deadlines))
  }

  // -------------------------------------------------------------------------------------------
  // Tiltify campaign + subscription

  /**
   * Loads the campaign (first time), makes sure the webhook subscription matches the campaign
   * kind, and re-activates the endpoint at most hourly. Failures are recorded, never thrown.
   */
  private async syncCampaign(now: number): Promise<void> {
    try {
      if (this.getMeta(META.infoAt) === null) await this.loadCampaignInfo()
      await this.ensureSubscription(now)
      this.setDeadline('subscribe', null)
      this.clearFailure('subscribe', META.subscribeError)
    } catch (error) {
      this.retryLater('subscribe', error)
    }
  }

  private async loadCampaignInfo(): Promise<void> {
    const fact = await getFact(await this.appToken(), this.requireCampaignId())
    this.ctx.storage.transactionSync(() => {
      this.setMeta(META.infoAt, Date.now())
      if (!fact) {
        this.setMeta(META.status, 'gone')
        return
      }
      const money = fact.amount_raised ?? fact.total_amount_raised ?? fact.goal
      this.setMeta(META.name, fact.name)
      this.setMeta(META.currency, money?.currency?.trim().toUpperCase() || null)
      this.setMeta(META.status, fact.status)
      if (!this.getMeta(META.kindHint)) this.setMeta(META.kind, factKind(fact))
    })
    // webhooks that arrived before the currency was known
    const base = this.getMeta(META.currency)
    if (base && this.hasEstimated()) this.recomputeEstimated(base, {})
  }

  private async ensureSubscription(now: number): Promise<void> {
    const endpointId = this.endpointId()
    if (!endpointId) return
    const campaignId = this.requireCampaignId()
    const types = subscriptionEventTypes(this.kind())
    const typesJson = JSON.stringify(types)
    if (
      this.getMeta(META.subState) !== 'subscribed' ||
      this.getMeta(META.subTypes) !== typesJson
    ) {
      // 'pending' first: if the answer is lost, the unsubscribe still deletes it
      this.setMeta(META.subState, 'pending')
      await putSubscription(await this.webhookToken(), endpointId, campaignId, types)
      this.setMeta(META.subState, 'subscribed')
      this.setMeta(META.subTypes, typesJson)
    }
    const activatedAt = Number(this.getMeta(META.activatedAt) ?? 0)
    if (now - activatedAt >= ACTIVATE_EVERY_MS) {
      // attempt time, not success: at most one call per hour either way
      this.setMeta(META.activatedAt, now)
      try {
        await activateEndpoint(await this.webhookToken(), endpointId)
      } catch (error) {
        console.warn('[donation-reader] endpoint activation failed', campaignId, loggableError(error))
      }
    }
  }

  private mayHaveSubscription(): boolean {
    const state = this.getMeta(META.subState)
    return state === 'pending' || state === 'subscribed'
  }

  /** The webhook endpoint id, or null when none is configured (REST-only mode). */
  private endpointId(): string | null {
    if (this.tuning.endpointId !== undefined) return this.tuning.endpointId
    return this.env.TILTIFY_WEBHOOK_ENDPOINT_ID?.trim() || null
  }

  private async appToken(): Promise<string> {
    const token = await new TiltifyAPI(this.env).getAppToken()
    if (!token) throw new Error('Tiltify app token unavailable')
    return token
  }

  private async webhookToken(): Promise<string> {
    const token = await new TiltifyAPI(this.env).getWebhookAppToken()
    if (!token) throw new Error('Tiltify webhook token unavailable')
    return token
  }

  // -------------------------------------------------------------------------------------------
  // Readers (sockets)

  /**
   * Open sockets. Inside webSocketClose the closing socket is no longer listed (it reports
   * CLOSING), so this is right there too.
   */
  private openSocketCount(): number {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).length
  }

  /** A reader opened or (re)subscribed since `generation`, or one is connected now. */
  private readerReturned(generation: number): boolean {
    return this.openGeneration !== generation || this.openSocketCount() > 0
  }

  /**
   * A socket subscribed (DEI onSubscribed): also a reconnect with an old token that skipped
   * open(). Cancels a pending unsubscribe, keeps reconciling, re-subscribes if needed.
   */
  private readerJoined(): void {
    if (!this.isOpened()) return
    this.openGeneration++
    const now = Date.now()
    this.ctx.storage.transactionSync(() => {
      this.setDeadline('unsubscribe', null)
      if (this.getDeadline('reconcile') === null) {
        this.setDeadline('reconcile', now + RECONCILE_EVERY_MS)
      }
      if (
        this.endpointId() &&
        this.getMeta(META.subState) !== 'subscribed' &&
        this.getDeadline('subscribe') === null
      ) {
        this.setDeadline('subscribe', now)
      }
    })
    this.scheduleAlarm().catch((error) =>
      console.error('[donation-reader] scheduling the alarm failed', loggableError(error)),
    )
  }

  /** The last reader left: delete the subscription after UNSUBSCRIBE_AFTER_MS (re-counted then). */
  private async readerLeft(): Promise<void> {
    if (!this.isOpened() || this.openSocketCount() > 0) return
    if (this.getDeadline('unsubscribe') === null) {
      this.setDeadline('unsubscribe', Date.now() + UNSUBSCRIBE_AFTER_MS)
    }
    await this.scheduleAlarm()
  }

  // -------------------------------------------------------------------------------------------
  // Donations

  /** Upserts a REST page; with `publish`, new and changed rows go out as events. */
  private async storeDonations(items: TiltifyDonationWire[], publish: boolean): Promise<void> {
    const readable: { d: TiltifyDonationWire; amount: ParsedAmount }[] = []
    for (const d of items) {
      try {
        readable.push({ d, amount: parseAmount(d) })
      } catch {
        console.warn('[donation-reader] skipped a donation with an unreadable amount', d.id)
      }
    }
    if (readable.length === 0) return
    const estimatedBefore = this.hasEstimated()
    const fx = await this.ratesFor(readable.map((r) => r.amount.currency))
    const now = Date.now()
    const results = this.ctx.storage.transactionSync(() =>
      readable.map(({ d, amount }) => this.upsert(d, amount, fx, now, 'rest', publish)),
    )
    if (publish) {
      for (const r of results) {
        if (!r.stale && r.changed && r.row) {
          this.publishEvent({ event: 'donation', donation: r.row, isNew: r.isNew })
        }
      }
    }
    if (this.hasEstimated() !== estimatedBefore) this.publishStatus()
  }

  /**
   * Insert or update one donation; `first_seen_at` is kept on an update. Every write records its
   * source time on the row (`source_at`, kept past the webhook_events prune), and data that is
   * not newer is skipped without touching any field (`stale`):
   * - a webhook whose `meta.generated_at` is not after the stored source time (an older delivery,
   *   or a replay of the same one after its `meta.id` was pruned);
   * - a REST page (source time = fetch time minus REST_LAG_MS) before the stored source time,
   *   i.e. while the row was written by a webhook within the last REST_LAG_MS.
   * Runs inside the caller's transactionSync (with the dedupe mark for webhooks). `withRow` also
   * returns the published row shape.
   */
  private upsert(
    d: TiltifyDonationWire,
    amount: ParsedAmount,
    fx: Fx,
    now: number,
    source: Source,
    withRow: boolean,
  ): UpsertResult {
    const sourceAt =
      source === 'rest' ? timestampFromMs(now - REST_LAG_MS) : source.webhookGeneratedAt
    const existing = this.sql
      .exec<DonationDbRow>('SELECT * FROM donations WHERE id = ?', d.id)
      .toArray()[0]
    if (existing?.source_at) {
      const stale =
        source === 'rest' ? sourceAt < existing.source_at : sourceAt <= existing.source_at
      if (stale) return { stale: true }
    }

    const cmp = this.comparable(amount, fx)
    const fields = donationFields(d, amount, cmp.minor, cmp.estimated, now)
    // Still pending: keep the time we first stored it instead of moving it to "now"
    if (existing && !d.completed_at && !d.created_at) fields.completed_at = existing.completed_at
    const changed = !existing || fieldsDiffer(existing, fields)
    const values = DONATION_FIELD_NAMES.map((name) => fields[name])
    if (!existing) {
      this.sql.exec(
        `INSERT INTO donations (${DONATION_FIELD_NAMES.join(', ')}, source_at, first_seen_at, updated_at) VALUES (${DONATION_FIELD_NAMES.map(() => '?').join(', ')}, ?, ?, ?)`,
        ...values,
        sourceAt,
        now,
        now,
      )
    } else if (changed) {
      this.sql.exec(
        `UPDATE donations SET ${DONATION_FIELD_NAMES.map((name) => `${name} = ?`).join(', ')}, source_at = ?, updated_at = ? WHERE id = ?`,
        ...values,
        sourceAt,
        now,
        d.id,
      )
    } else {
      this.sql.exec('UPDATE donations SET source_at = ? WHERE id = ?', sourceAt, d.id)
    }
    const row =
      withRow && changed
        ? fromDbRow(
            this.sql.exec<DonationListDbRow>(SELECT_ROW, d.id).one(),
            this.getMeta(META.campaignId),
          )
        : null
    return { stale: false, isNew: !existing, changed, row }
  }

  /** The amount in the campaign currency; `estimated` when no rate (or no currency) is known. */
  private comparable(amount: ParsedAmount, fx: Fx): { minor: number; estimated: boolean } {
    if (!fx.base) return { minor: amount.minor, estimated: true }
    if (amount.currency === fx.base) return { minor: amount.minor, estimated: false }
    const rate = fx.rates[amount.currency]
    if (rate === undefined) return { minor: amount.minor, estimated: true }
    try {
      return { minor: convertMinor(amount.minor, amount.currency, fx.base, rate), estimated: false }
    } catch {
      return { minor: amount.minor, estimated: true }
    }
  }

  /**
   * Rates from the campaign currency to `currencies` (and to the currencies of rows stored
   * without a rate), cached in `meta` for FX_TTL_MS. A failed refetch keeps using the old
   * cached rates and is not retried for FX_RETRY_MS. Rows stored without a rate are recomputed
   * as soon as their rate is known.
   */
  private async ratesFor(currencies: string[]): Promise<Fx> {
    const base = this.getMeta(META.currency)
    if (!base) return { base: null, rates: {} }
    const needed = [...new Set([...currencies, ...this.estimatedCurrencies()])].filter(
      (c) => c !== base,
    )
    let rates: Record<string, number> = {}
    if (needed.length > 0) {
      const now = Date.now()
      let fresh = false
      try {
        const cached = JSON.parse(this.getMeta(META.fxRates) ?? 'null') as {
          base: string
          at: number
          rates: Record<string, number>
        } | null
        if (cached && cached.base === base) {
          rates = cached.rates
          fresh = now - cached.at < FX_TTL_MS
        }
      } catch {
        // unreadable cache: refetch
      }
      const missing = needed.filter((c) => !fresh || rates[c] === undefined)
      const failedAt = Number(this.getMeta(META.fxFailedAt) ?? 0)
      if (missing.length > 0 && now - failedAt >= FX_RETRY_MS) {
        try {
          const fetched = await fetchLatestRates(base, [
            ...new Set([...Object.keys(rates), ...needed]),
          ])
          rates = { ...rates, ...fetched }
          this.setMeta(META.fxRates, JSON.stringify({ base, at: now, rates }))
          this.setMeta(META.fxFailedAt, null)
        } catch (error) {
          this.setMeta(META.fxFailedAt, now)
          console.warn('[donation-reader] exchange rates unavailable', base, loggableError(error))
        }
      }
    }
    this.recomputeEstimated(base, rates)
    return { base, rates }
  }

  /** Fixes rows stored without a rate: one UPDATE per currency that now has one. */
  private recomputeEstimated(base: string, rates: Record<string, number>) {
    if (!this.hasEstimated()) return
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        'UPDATE donations SET amount_cmp_minor = amount_minor, fx_estimated = 0 WHERE fx_estimated = 1 AND currency = ?',
        base,
      )
      for (const [currency, rate] of Object.entries(rates)) {
        if (currency === base) continue
        let factor: number
        try {
          factor = fxFactor(currency, base, rate)
        } catch {
          continue
        }
        this.sql.exec(
          'UPDATE donations SET amount_cmp_minor = CAST(ROUND(amount_minor * ?) AS INTEGER), fx_estimated = 0 WHERE fx_estimated = 1 AND currency = ?',
          factor,
          currency,
        )
      }
    })
  }

  private hasEstimated(): boolean {
    return (
      this.sql.exec('SELECT 1 FROM donations WHERE fx_estimated = 1 LIMIT 1').toArray().length > 0
    )
  }

  private estimatedCurrencies(): string[] {
    return this.sql
      .exec<{ currency: string }>(
        'SELECT DISTINCT currency FROM donations WHERE fx_estimated = 1',
      )
      .toArray()
      .map((r) => r.currency)
  }

  private isDuplicate(metaId: string): boolean {
    return (
      this.sql.exec('SELECT 1 FROM webhook_events WHERE meta_id = ?', metaId).toArray().length > 0
    )
  }

  private pruneWebhookEvents(now: number) {
    if (now - this.lastWebhookPrune < HOUR) return
    this.lastWebhookPrune = now
    this.sql.exec('DELETE FROM webhook_events WHERE received_at < ?', now - WEBHOOK_EVENT_TTL_MS)
  }

  /** Drops undo batches 10 minutes old or older (on every write that reads or adds one). */
  private pruneUndoBatches(now: number) {
    this.sql.exec('DELETE FROM undo_batches WHERE created_at <= ?', now - UNDO_TTL_MS)
  }

  private storedCount(): number {
    return this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM donations').one().n
  }

  private newestCompletedAt(): string | null {
    return this.sql
      .exec<{ newest: string | null }>('SELECT MAX(completed_at) AS newest FROM donations')
      .one().newest
  }

  // -------------------------------------------------------------------------------------------
  // Status

  private buildStatus(): DonationReaderStatus {
    if (!this.isOpened()) {
      return {
        state: 'idle',
        detail: null,
        stored: 0,
        backfillDone: false,
        subscribed: false,
        campaign: null,
      }
    }
    const stored = this.storedCount()
    const backfillDone = this.getMeta(META.backfillDone) !== null
    const subscribed = this.getMeta(META.subState) === 'subscribed'
    const hasEndpoint = this.endpointId() !== null
    const error = this.getMeta(META.syncError) ?? this.getMeta(META.subscribeError)
    let state: DonationReaderStatus['state']
    if (error) state = 'retrying'
    else if (!backfillDone) state = 'backfilling'
    else if (!hasEndpoint) state = 'rest-only'
    else if (subscribed) state = 'live'
    else state = 'idle'
    let detail = error
    if (!detail && this.hasEstimated()) detail = 'fx-unavailable'
    if (!detail && !hasEndpoint) detail = 'no-endpoint'
    if (!detail && this.getMeta(META.backfillCapped)) detail = 'capped'
    return {
      state,
      detail,
      stored,
      backfillDone,
      subscribed,
      campaign: {
        id: this.requireCampaignId(),
        name: this.getMeta(META.name),
        kind: this.kind(),
        currency: this.getMeta(META.currency),
        status: this.getMeta(META.status),
      },
    }
  }

  /**
   * Status goes only to connected readers: with nobody connected it would just fill the resume
   * table (backfill progress). Donation and read events are always published, so a reader
   * reconnecting within the resume window still gets them.
   */
  private publishStatus(status?: DonationReaderStatus) {
    if (!this.isOpened() || this.openSocketCount() === 0) return
    this.publishEvent({ event: 'status', status: status ?? this.buildStatus() })
  }

  // -------------------------------------------------------------------------------------------
  // Storage

  private get sql(): SqlStorage {
    return this.ctx.storage.sql
  }

  /** Whether our tables exist, without creating anything. */
  private hasSchema(): boolean {
    if (!this.schemaReady) {
      this.schemaReady =
        this.sql
          .exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
          .toArray().length > 0
    }
    return this.schemaReady
  }

  private ensureSchema() {
    if (this.hasSchema()) return
    this.sql.exec(`CREATE TABLE IF NOT EXISTS donations (
      id TEXT PRIMARY KEY,
      legacy_id INTEGER,
      campaign_id TEXT,
      team_event_id TEXT,
      amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL,
      amount_cmp_minor INTEGER NOT NULL,
      donor_name TEXT NOT NULL,
      donor_comment TEXT,
      completed_at TEXT NOT NULL,
      reward_ids TEXT,
      poll_id TEXT,
      poll_option_id TEXT,
      target_id TEXT,
      has_match INTEGER NOT NULL DEFAULT 0,
      sustained INTEGER NOT NULL DEFAULT 0,
      facts TEXT,
      fx_estimated INTEGER NOT NULL DEFAULT 0,
      source_at TEXT,
      first_seen_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`)
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS donations_completed ON donations (completed_at, id)',
    )
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS donations_amount ON donations (amount_cmp_minor, id)',
    )
    this.sql.exec(
      'CREATE INDEX IF NOT EXISTS donations_fx_estimated ON donations (currency) WHERE fx_estimated = 1',
    )
    this.sql.exec(`CREATE TABLE IF NOT EXISTS read_marks (
      donation_id TEXT PRIMARY KEY,
      read_by_user_id INTEGER NOT NULL,
      read_at INTEGER NOT NULL
    )`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS webhook_events (
      meta_id TEXT PRIMARY KEY,
      received_at INTEGER NOT NULL
    )`)
    this.ensureUndoTable()
    // meta last: hasSchema() looks for it
    this.sql.exec('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)')
    this.schemaReady = true
  }

  /**
   * "Mark all read" batches that can be undone. Not part of the `meta` check in hasSchema():
   * objects opened before the table existed create it on their first "Mark all read".
   */
  private ensureUndoTable() {
    if (this.undoTableReady) return
    this.sql.exec(`CREATE TABLE IF NOT EXISTS undo_batches (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      donation_ids TEXT NOT NULL,
      read_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`)
    this.undoTableReady = true
  }

  /** Whether `undo_batches` exists, without creating it. */
  private hasUndoTable(): boolean {
    if (!this.undoTableReady) {
      this.undoTableReady =
        this.sql
          .exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'undo_batches'")
          .toArray().length > 0
    }
    return this.undoTableReady
  }

  private getMeta(key: string): string | null {
    const row = this.sql
      .exec<{ v: string | null }>('SELECT v FROM meta WHERE k = ?', key)
      .toArray()[0]
    return row?.v ?? null
  }

  private setMeta(key: string, value: string | number | null) {
    if (value === null) {
      this.sql.exec('DELETE FROM meta WHERE k = ?', key)
    } else {
      this.sql.exec(
        'INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
        key,
        String(value),
      )
    }
  }

  private getDeadline(task: Task): number | null {
    const value = this.getMeta(deadlineKey(task))
    if (value === null) return null
    const at = Number(value)
    return Number.isFinite(at) ? at : null
  }

  private setDeadline(task: Task, at: number | null) {
    this.setMeta(deadlineKey(task), at)
  }

  /** Opened at least once (and not purged since). Creates nothing. */
  private isOpened(): boolean {
    return this.hasSchema() && this.getMeta(META.campaignId) !== null
  }

  private requireCampaignId(): string {
    const id = this.getMeta(META.campaignId)
    if (!id) throw new Error('DonationReaderCampaign: not opened')
    return id
  }

  private kind(): CampaignKind {
    return this.getMeta(META.kind) === 'team' ? 'team' : 'campaign'
  }
}
