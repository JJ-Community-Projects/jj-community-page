// Limits, timings and storage keys of the campaign donation reader (DonationReaderCampaign).

export const SECOND = 1_000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

/** Most donations a backfill stores (huge Jingle Jam campaigns opened by an admin). */
export const BACKFILL_CAP = 20_000
/** Tiltify pages (of 100) per backfill alarm run. */
export const BACKFILL_PAGES_PER_RUN = 5
/** Tiltify pages per gap-fill alarm run; a longer chain continues on the next run. */
export const GAPFILL_PAGES_PER_RUN = 20
/** Delay before a paged task's next run. */
export const STEP_MS = SECOND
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
export const RETENTION_RECHECK_MS = 7 * DAY
export const QUOTA_PAUSE_MS = 15 * MINUTE
/** A running task's deadline is pushed this far out, so an eviction mid-task re-runs it. */
export const TASK_LEASE_MS = 5 * MINUTE
export const RETRY_BASE_MS = 30 * SECOND
export const RETRY_MAX_MS = 10 * MINUTE
/** Tiltify deactivates an endpoint after about an hour of failed deliveries. */
export const ACTIVATE_EVERY_MS = HOUR
export const FX_TTL_MS = 12 * HOUR
export const FX_RETRY_MS = 10 * MINUTE
export const WEBHOOK_EVENT_TTL_MS = 7 * DAY
export const MARK_READ_MAX = 200
/** The overview's "last 12 hours": donations completed this recently. */
export const OVERVIEW_RECENT_MS = 12 * HOUR
/** How long "Mark all read" can be undone. */
export const UNDO_TTL_MS = 10 * MINUTE
/**
 * Most ids an undo batch keeps (the backfill cap): a "Mark all read" that marks more can't be
 * undone (no batch, `undoToken: null`).
 */
export const UNDO_MAX_IDS = BACKFILL_CAP
/** Ids per `read` event an undo publishes. */
export const UNDO_EVENT_CHUNK = 500

/** Alarm tasks, in the order a due alarm runs them (campaign info before anything that needs it). */
export const TASKS = [
  'subscribe',
  'backfill',
  'gapfill',
  'reconcile',
  'unsubscribe',
  'retention',
] as const
export type Task = (typeof TASKS)[number]

/** `meta` keys besides `alarm:<task>` and `fail:<task>` (storage.ts). */
export const META = {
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
  /** Until when (epoch ms) the last Tiltify answer reported a low hourly quota. */
  quotaLowUntil: 'quota:low_until',
} as const
export type MetaKey = (typeof META)[keyof typeof META]
