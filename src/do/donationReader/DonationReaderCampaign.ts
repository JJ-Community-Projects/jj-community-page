import { onError } from '@orpc/client'
import { DurableIteratorObject } from '@orpc/experimental-durable-iterator/durable-object'
import { z } from 'zod/v4'
import { loggableError } from '../../lib/db/loggableError.ts'
import {
  activateEndpoint,
  deleteSubscription,
  getFact,
  isQuotaLow,
  listFactMatches,
  listFactDonations,
  putSubscription,
} from '../../lib/external-apis/tiltify/index.ts'
import {
  DonationListQuerySchema,
  TiltifyWebhookEnvelopeSchema,
  type DonationListPage,
  type DonationListQuery,
  type DonationReaderEvent,
  type DonationReaderOverview,
  type DonationReaderStatus,
  type TiltifyDonationWire,
  type TiltifyWebhookEnvelope,
} from '../../lib/schema/donationReader.ts'
import { TiltifyAPI } from '../../lib/TiltifyAPI.ts'
import { chunk } from '../utils/chunk.ts'
import { safeClose } from '../utils/safeClose.ts'
import { factKind, subscriptionEventTypes, type CampaignKind } from './campaignKind.ts'
import {
  ACTIVATE_EVERY_MS,
  BACKFILL_CAP,
  BACKFILL_PAGES_PER_RUN,
  GAPFILL_OVERLAP_MS,
  GAPFILL_PAGES_PER_RUN,
  MATCHES_EVERY_MS,
  MATCHES_FRESH_MS,
  META,
  OVERVIEW_RECENT_MS,
  QUOTA_PAUSE_MS,
  RECONCILE_EVERY_MS,
  RETENTION_IDLE_MS,
  RETENTION_RECHECK_MS,
  STEP_MS,
  TASKS,
  UNDO_EVENT_CHUNK,
  UNDO_MAX_IDS,
  UNSUBSCRIBE_AFTER_MS,
  type Task,
} from './constants.ts'
import {
  parseDonations,
  upsertDonation,
  type ParsedDonation,
  type Source,
  type UpsertResult,
} from './donations.ts'
import { ratesFor, recomputeEstimated } from './fx.ts'
import {
  activeMatches,
  matchDonationIds,
  matchedTotal,
  mergeMatches,
  readMatches,
  replaceMatches,
} from './matches.ts'
import { buildCountSql, buildListSql, encodeCursor, INVALID_CURSOR } from './listQuery.ts'
import {
  markAllUnread,
  MarkAllReadInputSchema,
  MarkReadInputSchema,
  setReadMarks,
  takeUndoBatch,
  UndoMarkAllInputSchema,
  type MarkAllReadResult,
  type UndoMarkAllResult,
} from './readMarks.ts'
import {
  fromDbRow,
  normalizeTimestamp,
  parseAmount,
  timestampFromMs,
  timestampMs,
  type DonationListDbRow,
  type ParsedAmount,
} from './rows.ts'
import { QuotaLowError, TaskScheduler } from './scheduler.ts'
import { CampaignStore } from './storage.ts'

// One campaign's donation reader (personal or team), keyed `donations:<campaignId>` (channels.ts) so
// the WebSocket upgrade, webhook route and oRPC procedures reach the same object.
// - Live donations come via Tiltify webhook. REST only backfills history (first open), fills the gap
//   since the last open, and, while a reader is connected, reconciles webhooks Tiltify failed to send.
// - Subscription made on open() (or reconnect), deleted 15 min after the last reader left. Retired and
//   unopened for 30 days: everything deleted.
// - Read marks are shared and pushed on the channel; "Mark all read" is undoable by its user for 10 min.
// - One alarm multiplexed over the tasks (scheduler.ts). Nothing stored before the first open().
// Never logs donor names, comments or tokens: ids, statuses and counts only.

const OpenInputSchema = z.object({
  campaignId: z.string().min(1).max(64),
  kind: z.enum(['campaign', 'team']).optional(),
})

export type IngestResult = {
  stored: boolean
  duplicate: boolean
  /** not-open: nothing stored; invalid: unreadable; stale: older than stored (meta.id still marked seen) */
  reason?: 'not-open' | 'invalid' | 'stale'
}

export class DonationReaderCampaign extends DurableIteratorObject<DonationReaderEvent> {
  /** Per instance so tests can override. `endpointId`: undefined = from env, null = none (REST only). */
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

  private readonly store: CampaignStore
  private readonly tasks: TaskScheduler
  /** Counts opens and (re)subscribing sockets, so a slow task can see a reader came back. */
  private openGeneration = 0
  /** Set by the retention purge so the running alarm stops and touches nothing more. */
  private purged = false

  constructor(state: DurableObjectState<{}>, env: Env) {
    // onSubscribed fires for every subscribing socket, incl. a reconnect with an old token (no open())
    let self: DonationReaderCampaign | undefined
    super(state, env, {
      signingKey: env.ORPC_DEI_SIGNING_KEY,
      resumeRetentionSeconds: 60,
      interceptors: [onError((e) => console.error(loggableError(e)))],
      onSubscribed: () => self?.readerJoined(),
    })
    self = this
    this.store = new CampaignStore(state.storage)
    this.tasks = new TaskScheduler(this.store)
    // Migrate on wake: an object opened under an older schema migrates before anything else runs
    const store = this.store
    void state.blockConcurrencyWhile(() => store.migrateIfCreated())
  }

  // ---- RPC ----

  /**
   * Called by the procedure before it hands out the channel token. First open creates the tables,
   * loads the campaign and starts the backfill; every open ensures the webhook subscription, cancels
   * a pending unsubscribe and queues a gap-fill. Tiltify failures don't throw: shown as `retrying`,
   * retried on the alarm.
   */
  async open(input: { campaignId: string; kind?: CampaignKind }): Promise<DonationReaderStatus> {
    const { campaignId, kind } = OpenInputSchema.parse(input)
    const store = this.store
    await store.ensureSchema()
    const stored = store.get(META.campaignId)
    if (stored !== null && stored !== campaignId) {
      throw new Error(`DonationReaderCampaign: opened for ${campaignId}, holds ${stored}`)
    }
    this.openGeneration++
    const now = Date.now()
    store.transaction(() => {
      if (stored === null) {
        store.set(META.campaignId, campaignId)
        store.set(META.openedAt, now)
        store.set(META.kind, kind ?? 'campaign')
      }
      if (kind) {
        store.set(META.kind, kind)
        store.set(META.kindHint, 1)
      }
      store.set(META.lastOpenedAt, now)
      store.setDeadline('unsubscribe', null)
      store.setDeadline('retention', now + RETENTION_IDLE_MS)
      store.setDeadlineIfUnset('reconcile', now + RECONCILE_EVERY_MS)
      this.queueMatches(now)
      if (store.get(META.backfillDone)) store.setDeadline('gapfill', now)
      else store.setDeadlineIfUnset('backfill', now)
    })
    await this.syncCampaign(now)
    await this.tasks.schedule()
    const status = this.buildStatus()
    this.publishStatus(status)
    return status
  }

  /**
   * One delivery, verified by the route. Deduped on `meta.id`; a new delivery for a stored donation is
   * an edit (`isNew: false`, `first_seen_at` kept); one generated before the stored data is `stale`.
   */
  async ingestWebhook(envelope: TiltifyWebhookEnvelope): Promise<IngestResult> {
    if (!this.store.isOpened()) return { stored: false, duplicate: false, reason: 'not-open' }
    const parsed = TiltifyWebhookEnvelopeSchema.safeParse(envelope)
    if (!parsed.success) return { stored: false, duplicate: false, reason: 'invalid' }
    const { data, meta } = parsed.data
    // Defence in depth: reject a delivery routed here that names another campaign
    const own = this.store.requireCampaignId()
    const named = [
      meta.subscription_source_id,
      data.campaign_id,
      data.team_event_id,
      ...(data.facts ?? []).map((fact) => fact.id),
    ]
    if (!named.includes(own)) return { stored: false, duplicate: false, reason: 'invalid' }
    if (this.store.isDuplicate(meta.id)) return { stored: false, duplicate: true }

    let amount: ParsedAmount
    try {
      amount = parseAmount(data)
    } catch {
      console.warn('[donation-reader] webhook donation with an unreadable amount', data.id)
      return { stored: false, duplicate: false, reason: 'invalid' }
    }
    const source = {
      webhookGeneratedAt: normalizeTimestamp(meta.generated_at) ?? timestampFromMs(Date.now()),
    }
    // Dedupe mark + upsert in one transaction: a failed upsert must not make Tiltify's retry a
    // "duplicate". Re-checked inside: a retention purge may run during the rates fetch.
    const result = await this.storeParsed([{ d: data, amount }], source, true, (now) => {
      if (!this.store.isOpened()) return 'not-open'
      if (this.store.isDuplicate(meta.id)) return 'duplicate'
      this.store.markWebhookSeen(meta.id, now)
      return null
    })
    if (result === 'not-open') return { stored: false, duplicate: false, reason: 'not-open' }
    if (result === 'duplicate') return { stored: false, duplicate: true }
    this.store.pruneWebhookEvents(Date.now())
    const upserted = result[0]
    if (upserted?.stale) return { stored: false, duplicate: false, reason: 'stale' }
    // A new donation carries the matches as they are now (an edit may carry old copies)
    if (upserted?.isNew) {
      mergeMatches(this.store, data.donation_matches ?? [], source.webhookGeneratedAt)
    }
    return { stored: true, duplicate: false }
  }

  /**
   * Server-side filter + sort, `offset` or keyset `cursor` pagination; `total` = rows matching. A bad
   * cursor (or one for another sort) gives an empty page with `invalidCursor: true`, not a throw:
   * a rejecting RPC method is reported as an error on the object's side.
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
    if (!this.store.isOpened()) return { items: [], nextCursor: null, total: 0 }
    const sql = this.store.sql
    const rows = sql.exec<DonationListDbRow>(built.sql, ...built.params).toArray()
    const count = buildCountSql(parsed)
    const total = sql.exec<{ n: number }>(count.sql, ...count.params).one().n
    const more = rows.length > parsed.limit
    const page = more ? rows.slice(0, parsed.limit) : rows
    const own = this.store.get(META.campaignId)
    return {
      items: page.map((row) => fromDbRow(row, own)),
      nextCursor: more ? encodeCursor(parsed.sort, page[page.length - 1]) : null,
      total,
    }
  }

  /** Read marks are shared by everyone on the campaign. Unknown ids are skipped. */
  async markRead(input: {
    donationIds: string[]
    read: boolean
    userId: number
  }): Promise<{ updated: number }> {
    const { donationIds, read, userId } = MarkReadInputSchema.parse(input)
    if (!this.store.isOpened()) return { updated: 0 }
    const at = Date.now()
    const updated = setReadMarks(this.store, [...new Set(donationIds)], read, userId, at)
    if (updated.length > 0) {
      this.publishEvent({ event: 'read', donationIds: updated, read, by: userId, at })
    }
    return { updated: updated.length }
  }

  /**
   * Marks unread donations completed at or before `upTo` (default: all) read. Marked ids are kept
   * 10 min as an undo batch; over `undoMaxIds` (or nothing marked) no batch and `undoToken` is null.
   */
  async markAllRead(input: { userId: number; upTo?: string }): Promise<MarkAllReadResult> {
    const { userId, upTo } = MarkAllReadInputSchema.parse(input)
    if (!this.store.isOpened()) return { updated: 0, undoToken: null }
    const bound = upTo ? normalizeTimestamp(upTo) : this.store.newestCompletedAt()
    if (!bound) return { updated: 0, undoToken: null }
    const at = Date.now()
    const result = markAllUnread(this.store, userId, bound, at, this.tuning.undoMaxIds)
    if (result.updated > 0) this.publishEvent({ event: 'readAll', upTo: bound, by: userId, at })
    return result
  }

  /**
   * Undoes the caller's own "Mark all read" within 10 min; donations re-marked since stay read. Uses
   * up the batch; one `read` event per `undoEventChunk` ids. Unknown/expired/other user's token:
   * `expired`, returned not thrown (a rejecting RPC method is reported as an error on the object's side).
   */
  async undoMarkAll(input: { token: string; userId: number }): Promise<UndoMarkAllResult> {
    const parsed = UndoMarkAllInputSchema.safeParse(input)
    const expired: UndoMarkAllResult = { updated: 0, expired: true }
    if (!parsed.success || !this.store.isOpened()) return expired
    const { token, userId } = parsed.data
    const now = Date.now()
    const ids = takeUndoBatch(this.store, token, userId, now)
    if (!ids) return expired
    for (const part of chunk(ids, this.tuning.undoEventChunk)) {
      this.publishEvent({ event: 'read', donationIds: part, read: false, by: userId, at: now })
    }
    return { updated: ids.length }
  }

  async status(): Promise<DonationReaderStatus> {
    return this.buildStatus()
  }

  /**
   * Over all stored donations (no filter): counts (total, last 12 h, read, unread), the converted
   * sums (all plus matched money not stored yet, last 12 h) and the active donation matches.
   * Empty before the first open.
   */
  async overview(): Promise<DonationReaderOverview> {
    const store = this.store
    if (!store.isOpened()) {
      return {
        total: 0,
        last12h: 0,
        read: 0,
        unread: 0,
        currency: null,
        raisedMinor: 0,
        matchedMinor: 0,
        raised12hMinor: 0,
        raisedPartial: false,
        raisedEstimated: false,
        matches: [],
      }
    }
    const now = Date.now()
    const counts = store.counts(timestampFromMs(now - OVERVIEW_RECENT_MS))
    const currency = store.get(META.currency)
    const matches = readMatches(store)
    const matched = matchedTotal(
      matches,
      currency,
      store.storedDonationIds(matchDonationIds(matches)),
    )
    return {
      total: counts.total,
      last12h: counts.since,
      read: counts.read,
      unread: counts.total - counts.read,
      currency,
      raisedMinor: counts.raisedMinor + matched,
      matchedMinor: matched,
      raised12hMinor: counts.raisedSinceMinor,
      raisedPartial: store.get(META.backfillCapped) !== null,
      raisedEstimated: store.hasEstimated(),
      matches: activeMatches(matches, timestampFromMs(now)),
    }
  }

  // ---- Durable Object events ----

  async alarm(): Promise<void> {
    if (!this.store.isOpened()) {
      await this.ctx.storage.deleteAlarm()
      return
    }
    for (const task of TASKS) {
      // Read fresh each time: an earlier task (or an RPC during its await) may move deadlines
      const due = this.store.getDeadline(task)
      if (due === null || due > Date.now()) continue
      const lease = this.tasks.lease(task)
      await this.tasks.schedule()
      try {
        await this.runTask(task)
        if (!this.purged) this.tasks.release(task, lease)
      } catch (error) {
        if (!this.purged) this.retryLater(task, error)
      }
      if (this.purged) {
        this.purged = false
        return
      }
    }
    await this.tasks.schedule()
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    await super.webSocketClose(ws, code, reason, wasClean)
    // Answer the client's close: this compatibility date has no automatic close reply
    safeClose(ws, code, reason)
    await this.readerLeft()
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    // the same DEI cleanup as a close
    await super.webSocketClose(ws, 1006, 'error', false)
    await this.readerLeft()
  }

  // ---- Alarm tasks ----

  private async runTask(task: Task): Promise<void> {
    switch (task) {
      case 'subscribe':
        // handles its own failures (retry deadline + status)
        return this.syncCampaign(Date.now())
      case 'backfill':
        return this.runBackfill()
      case 'gapfill':
        if (await this.runGapFill()) this.clearFailure('gapfill')
        return
      case 'reconcile':
        if (await this.runReconcile()) this.clearFailure('reconcile')
        return
      case 'matches':
        await this.runMatches()
        this.clearFailure('matches')
        return
      case 'unsubscribe':
        await this.runUnsubscribe()
        this.clearFailure('unsubscribe')
        return
      case 'retention':
        await this.runRetention()
        if (!this.purged) this.clearFailure('retention')
        return
    }
  }

  /**
   * Backfill and gap-fill need the campaign currency: until the campaign info is loaded, queue
   * its retry (the `subscribe` task) and come back right after it. True when waiting.
   */
  private waitForCampaignInfo(task: 'backfill' | 'gapfill'): boolean {
    if (this.store.get(META.infoAt) !== null) return false
    const retryAt = this.store.setDeadlineIfUnset('subscribe', Date.now())
    this.store.setDeadline(task, retryAt + STEP_MS)
    return true
  }

  /**
   * Pages the whole cursor chain from the start, a few pages per run (Tiltify's order is undocumented,
   * so nothing is skipped). Rows aren't published one by one: readers refetch on status events.
   */
  private async runBackfill(): Promise<void> {
    const store = this.store
    if (store.get(META.backfillDone)) return
    if (this.waitForCampaignInfo('backfill')) return
    const campaignId = store.requireCampaignId()
    const token = await this.appToken()
    let cursor = store.get(META.backfillCursor)
    for (let page = 0; page < this.tuning.backfillPagesPerRun; page++) {
      const result = await listFactDonations(token, campaignId, { after: cursor ?? undefined })
      this.clearFailure('backfill', false)
      await this.storeDonations(result.data, false)
      cursor = result.nextCursor
      store.set(META.backfillCursor, cursor)
      const capped = cursor !== null && store.storedCount() >= this.tuning.backfillCap
      if (cursor === null || capped) {
        this.finishBackfill(capped)
        return
      }
      if (isQuotaLow(result.quota)) throw new QuotaLowError()
      if (page % 2 === 1) this.publishStatus()
    }
    store.setDeadline('backfill', Date.now() + STEP_MS)
    this.publishStatus()
  }

  private finishBackfill(capped: boolean) {
    const store = this.store
    store.transaction(() => {
      store.set(META.backfillDone, 1)
      store.set(META.backfillCapped, capped ? 1 : null)
      store.set(META.backfillCursor, null)
      store.setDeadline('backfill', null)
      store.setDeadline('gapfill', Date.now())
    })
    console.warn('[donation-reader] backfill done', store.get(META.campaignId), {
      stored: store.storedCount(),
      capped,
    })
    this.publishStatus()
  }

  /**
   * Everything completed since the newest stored donation minus GAPFILL_OVERLAP_MS. Bound and cursor
   * persist in `meta` until the chain ends, so a long chain continues next run (never relying on REST
   * order). New/changed rows go out as `donation` events. False when skipped (backfill, no info).
   */
  private async runGapFill(): Promise<boolean> {
    const store = this.store
    if (!store.get(META.backfillDone)) return false
    if (this.waitForCampaignInfo('gapfill')) return false
    const campaignId = store.requireCampaignId()
    // rows stored without a rate: try again for one
    if (store.hasEstimated()) await ratesFor(store, [])
    let cursor = store.get(META.gapfillCursor)
    let bound = store.get(META.gapfillBound) ?? ''
    if (cursor === null) {
      const newest = store.newestCompletedAt()
      bound = newest ? new Date(timestampMs(newest) - GAPFILL_OVERLAP_MS).toISOString() : ''
      store.set(META.gapfillBound, bound)
    }
    const token = await this.appToken()
    for (let page = 0; page < this.tuning.gapfillPagesPerRun; page++) {
      const result = await listFactDonations(token, campaignId, {
        completedAfter: bound || undefined,
        after: cursor ?? undefined,
      })
      await this.storeDonations(result.data, true)
      // Remember a low quota even on a one-page run: the 2-min reconcile reads it and pauses
      store.set(META.quotaLowUntil, isQuotaLow(result.quota) ? Date.now() + QUOTA_PAUSE_MS : null)
      if (result.nextCursor === null) {
        store.set(META.gapfillCursor, null)
        store.set(META.gapfillBound, null)
        return true
      }
      cursor = result.nextCursor
      store.set(META.gapfillCursor, cursor)
      if (isQuotaLow(result.quota)) throw new QuotaLowError()
    }
    store.setDeadline('gapfill', Date.now() + STEP_MS)
    return true
  }

  /**
   * While a reader is connected: slow gap-fill every RECONCILE_EVERY_MS (webhooks lost while the
   * endpoint was deactivated; the only live source in REST-only mode). With nobody connected it stops
   * and queues the unsubscribe if nothing did (token never used, or a socket ended without a close).
   */
  private async runReconcile(): Promise<boolean> {
    if (this.openSocketCount() === 0) {
      this.store.setDeadlineIfUnset('unsubscribe', Date.now() + UNSUBSCRIBE_AFTER_MS)
      return false
    }
    this.store.setDeadline('reconcile', Date.now() + RECONCILE_EVERY_MS)
    // Tiltify's quota is shared with the rest of the site: skip this round while it is low
    if (Number(this.store.get(META.quotaLowUntil) ?? 0) > Date.now()) return false
    if (this.needsResubscribe()) await this.syncCampaign(Date.now())
    return this.runGapFill()
  }

  /**
   * Fetches the donation matches (they replace the stored set), every MATCHES_EVERY_MS while
   * a reader is connected or the campaign was opened that recently (its socket may not be up yet).
   * Skipped while Tiltify's quota is low. Failures back off without a status error.
   */
  private async runMatches(): Promise<void> {
    const store = this.store
    const now = Date.now()
    const openedRecently = now - Number(store.get(META.lastOpenedAt) ?? 0) < MATCHES_EVERY_MS
    if (this.openSocketCount() === 0 && !openedRecently) return
    store.setDeadline('matches', now + MATCHES_EVERY_MS)
    if (Number(store.get(META.quotaLowUntil) ?? 0) > now) return
    const result = await listFactMatches(await this.appToken(), store.requireCampaignId())
    const fetchedAt = Date.now()
    store.transaction(() => {
      replaceMatches(store, result.data, timestampFromMs(fetchedAt))
      store.set(META.matchesFetchedAt, fetchedAt)
      if (isQuotaLow(result.quota)) store.set(META.quotaLowUntil, fetchedAt + QUOTA_PAUSE_MS)
    })
  }

  /** Queues a matches fetch: now when the last one is older than MATCHES_FRESH_MS, else later. */
  private queueMatches(now: number) {
    const fetchedAt = Number(this.store.get(META.matchesFetchedAt) ?? 0)
    const fresh = now - fetchedAt < MATCHES_FRESH_MS
    this.store.setDeadlineIfUnset('matches', fresh ? fetchedAt + MATCHES_EVERY_MS : now)
  }

  /** The last reader left UNSUBSCRIBE_AFTER_MS ago: delete the Tiltify subscription. */
  private async runUnsubscribe(): Promise<void> {
    const store = this.store
    if (this.openSocketCount() > 0) {
      // a reader is back: keep reconciling for it
      store.setDeadlineIfUnset('reconcile', Date.now() + RECONCILE_EVERY_MS)
      return
    }
    const generation = this.openGeneration
    store.setDeadline('reconcile', null)
    const endpointId = this.endpointId()
    const hadSubscription = this.mayHaveSubscription()
    if (endpointId && hadSubscription) {
      // also after a PUT whose answer was lost ('pending'); a 404 counts as success
      await deleteSubscription(await this.webhookToken(), endpointId, store.requireCampaignId())
    }
    store.transaction(() => {
      store.set(META.subState, null)
      store.set(META.subTypes, null)
      store.setDeadline('subscribe', null)
      // nobody is reading: a failing PUT is no longer "retrying"
      store.set(META.subscribeError, null)
      store.setFailures('subscribe', null)
      // A reader opened or reconnected while the DELETE was in flight: subscribe again
      if (this.readerReturned(generation)) store.setDeadline('subscribe', Date.now())
    })
    if (hadSubscription) this.publishStatus()
  }

  /**
   * Re-armed by every open to last open + RETENTION_IDLE_MS. Deletes everything once the campaign is
   * retired (or gone) and unopened since; else rechecks later. Aborts if a reader shows up mid-call.
   */
  private async runRetention(): Promise<void> {
    const store = this.store
    const now = Date.now()
    const lastOpened = Number(store.get(META.lastOpenedAt) ?? 0)
    if (now - lastOpened < RETENTION_IDLE_MS) {
      store.setDeadline('retention', lastOpened + RETENTION_IDLE_MS)
      return
    }
    const generation = this.openGeneration
    if (this.readerReturned(generation)) {
      store.setDeadline('retention', now + RETENTION_RECHECK_MS)
      return
    }
    const campaignId = store.requireCampaignId()
    const fact = await getFact(await this.appToken(), campaignId)
    if (this.readerReturned(generation)) {
      store.setDeadline('retention', Date.now() + RETENTION_RECHECK_MS)
      return
    }
    if (fact && fact.status !== 'retired') {
      store.set(META.status, fact.status)
      store.setDeadline('retention', now + RETENTION_RECHECK_MS)
      return
    }
    const endpointId = this.endpointId()
    if (endpointId && this.mayHaveSubscription()) {
      await deleteSubscription(await this.webhookToken(), endpointId, campaignId)
      store.set(META.subState, null)
      store.set(META.subTypes, null)
    }
    if (this.readerReturned(generation)) {
      store.setDeadline('subscribe', Date.now())
      store.setDeadline('retention', Date.now() + RETENTION_RECHECK_MS)
      return
    }
    console.warn('[donation-reader] retention: deleting campaign data', campaignId, {
      stored: store.storedCount(),
      status: fact?.status ?? 'gone',
    })
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
    store.forget()
    this.purged = true
  }

  /** A task failed: back off and show it in the status. */
  private retryLater(task: Task, error: unknown) {
    if (this.tasks.retryLater(task, error)) this.publishStatus()
  }

  /** A task succeeded: reset its back-off and clear its status error (publishing the change). */
  private clearFailure(task: Task, publish = true) {
    if (this.tasks.clearFailure(task) && publish) this.publishStatus()
  }

  // ---- Tiltify campaign + subscription ----

  /**
   * Loads the campaign (first time), makes sure the webhook subscription matches the campaign
   * kind, and re-activates the endpoint at most hourly. Failures are recorded, never thrown.
   */
  private async syncCampaign(now: number): Promise<void> {
    try {
      if (this.store.get(META.infoAt) === null) await this.loadCampaignInfo()
      await this.ensureSubscription(now)
      this.store.setDeadline('subscribe', null)
      this.clearFailure('subscribe')
    } catch (error) {
      this.retryLater('subscribe', error)
    }
  }

  private async loadCampaignInfo(): Promise<void> {
    const store = this.store
    const fact = await getFact(await this.appToken(), store.requireCampaignId())
    store.transaction(() => {
      store.set(META.infoAt, Date.now())
      if (!fact) {
        store.set(META.status, 'gone')
        return
      }
      const money = fact.amount_raised ?? fact.total_amount_raised ?? fact.goal
      store.set(META.name, fact.name)
      store.set(META.currency, money?.currency?.trim().toUpperCase() || null)
      store.set(META.status, fact.status)
      if (!store.get(META.kindHint)) store.set(META.kind, factKind(fact))
    })
    // webhooks that arrived before the currency was known
    const base = store.get(META.currency)
    if (base && store.hasEstimated()) recomputeEstimated(store, base, {})
  }

  private async ensureSubscription(now: number): Promise<void> {
    const store = this.store
    const endpointId = this.endpointId()
    if (!endpointId) return
    const campaignId = store.requireCampaignId()
    const types = subscriptionEventTypes(store.kind())
    const typesJson = JSON.stringify(types)
    if (store.get(META.subState) !== 'subscribed' || store.get(META.subTypes) !== typesJson) {
      // 'pending' first: if the answer is lost, the unsubscribe still deletes it
      store.set(META.subState, 'pending')
      await putSubscription(await this.webhookToken(), endpointId, campaignId, types)
      store.set(META.subState, 'subscribed')
      store.set(META.subTypes, typesJson)
    }
    const activatedAt = Number(store.get(META.activatedAt) ?? 0)
    if (now - activatedAt >= ACTIVATE_EVERY_MS) {
      // attempt time, not success: at most one call per hour either way
      store.set(META.activatedAt, now)
      try {
        await activateEndpoint(await this.webhookToken(), endpointId)
      } catch (error) {
        console.warn('[donation-reader] endpoint activation failed', campaignId, loggableError(error))
      }
    }
  }

  private mayHaveSubscription(): boolean {
    const state = this.store.get(META.subState)
    return state === 'pending' || state === 'subscribed'
  }

  /** A webhook endpoint is configured, the subscription isn't confirmed and no retry is queued. */
  private needsResubscribe(): boolean {
    return (
      this.endpointId() !== null &&
      this.store.get(META.subState) !== 'subscribed' &&
      this.store.getDeadline('subscribe') === null
    )
  }

  /** null: no endpoint configured (REST-only mode). */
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

  // ---- Readers (sockets) ----

  /** Correct inside webSocketClose too: the closing socket reports CLOSING, so it isn't counted. */
  private openSocketCount(): number {
    return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN).length
  }

  /** A reader opened or (re)subscribed since `generation`, or one is connected now. */
  private readerReturned(generation: number): boolean {
    return this.openGeneration !== generation || this.openSocketCount() > 0
  }

  /**
   * DEI onSubscribed, incl. a reconnect with an old token that skipped open(). Cancels a pending
   * unsubscribe, keeps reconciling, re-subscribes if needed.
   */
  private readerJoined(): void {
    if (!this.store.isOpened()) return
    this.openGeneration++
    const now = Date.now()
    this.store.transaction(() => {
      this.store.setDeadline('unsubscribe', null)
      this.store.setDeadlineIfUnset('reconcile', now + RECONCILE_EVERY_MS)
      this.queueMatches(now)
      if (this.needsResubscribe()) this.store.setDeadline('subscribe', now)
    })
    this.tasks
      .schedule()
      .catch((error) =>
        console.error('[donation-reader] scheduling the alarm failed', loggableError(error)),
      )
  }

  /** The last reader left: delete the subscription after UNSUBSCRIBE_AFTER_MS (re-counted then). */
  private async readerLeft(): Promise<void> {
    if (!this.store.isOpened() || this.openSocketCount() > 0) return
    this.store.setDeadlineIfUnset('unsubscribe', Date.now() + UNSUBSCRIBE_AFTER_MS)
    await this.tasks.schedule()
  }

  // ---- Donations ----

  /** Upserts a REST page; with `publish`, new and changed rows go out as events. */
  private async storeDonations(items: TiltifyDonationWire[], publish: boolean): Promise<void> {
    const readable = parseDonations(items)
    if (readable.length > 0) await this.storeParsed(readable, 'rest', publish)
  }

  /**
   * Upserts donations in one transaction, after fetching the exchange rates they need. With
   * `publishRows`, new and changed rows go out as `donation` events; the status goes out when
   * the "stored without a rate" state flips. `guard` runs first inside the transaction (the
   * webhook's dedupe mark): a value it returns aborts and is returned instead.
   */
  private async storeParsed<G extends string = never>(
    items: ParsedDonation[],
    source: Source,
    publishRows: boolean,
    guard?: (now: number) => G | null,
  ): Promise<UpsertResult[] | G> {
    const store = this.store
    const estimatedBefore = store.hasEstimated()
    const fx = await ratesFor(
      store,
      items.map((item) => item.amount.currency),
    )
    const now = Date.now()
    const results = store.transaction(() => {
      const stop = guard?.(now)
      if (stop) return stop
      return items.map((item) => upsertDonation(store, item, fx, now, source, publishRows))
    })
    if (typeof results === 'string') return results
    if (publishRows) {
      for (const r of results) {
        if (!r.stale && r.changed && r.row) {
          this.publishEvent({ event: 'donation', donation: r.row, isNew: r.isNew })
        }
      }
    }
    if (store.hasEstimated() !== estimatedBefore) this.publishStatus()
    return results
  }

  // ---- Status ----

  private buildStatus(): DonationReaderStatus {
    const store = this.store
    if (!store.isOpened()) {
      return {
        state: 'idle',
        detail: null,
        stored: 0,
        backfillDone: false,
        subscribed: false,
        campaign: null,
      }
    }
    const stored = store.storedCount()
    const backfillDone = store.get(META.backfillDone) !== null
    const subscribed = store.get(META.subState) === 'subscribed'
    const hasEndpoint = this.endpointId() !== null
    const error = store.get(META.syncError) ?? store.get(META.subscribeError)
    let state: DonationReaderStatus['state']
    if (error) state = 'retrying'
    else if (!backfillDone) state = 'backfilling'
    else if (!hasEndpoint) state = 'rest-only'
    else if (subscribed) state = 'live'
    else state = 'idle'
    let detail = error
    if (!detail && store.hasEstimated()) detail = 'fx-unavailable'
    if (!detail && !hasEndpoint) detail = 'no-endpoint'
    if (!detail && store.get(META.backfillCapped)) detail = 'capped'
    return {
      state,
      detail,
      stored,
      backfillDone,
      subscribed,
      campaign: {
        id: store.requireCampaignId(),
        name: store.get(META.name),
        kind: store.kind(),
        currency: store.get(META.currency),
        status: store.get(META.status),
      },
    }
  }

  /**
   * Status goes only to connected readers: with nobody connected it would just fill the resume
   * table (backfill progress). Donation and read events are always published, so a reader
   * reconnecting within the resume window still gets them.
   */
  private publishStatus(status?: DonationReaderStatus) {
    if (!this.store.isOpened() || this.openSocketCount() === 0) return
    this.publishEvent({ event: 'status', status: status ?? this.buildStatus() })
  }
}
