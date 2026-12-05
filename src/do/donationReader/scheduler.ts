import { loggableError } from '../../lib/db/loggableError.ts'
import { TiltifyHttpError } from '../../lib/external-apis/tiltify/index.ts'
import {
  META,
  QUOTA_PAUSE_MS,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  SECOND,
  TASK_LEASE_MS,
  TASKS,
  type MetaKey,
  type Task,
} from './constants.ts'
import type { CampaignStore } from './storage.ts'

// One Durable Object alarm, multiplexed over the campaign's tasks: each task keeps its deadline
// in `meta` (`alarm:<task>`) and the alarm is set to the earliest one. Failed tasks back off and
// show as a status error until their next success.

/** Tiltify's hourly quota is nearly used up (shared with the rest of the site): pause. */
export class QuotaLowError extends Error {
  constructor() {
    super('Tiltify quota low')
    this.name = 'QuotaLowError'
  }
}

/** How long a failed task waits (Retry-After / the quota pause, else exponential back-off). */
export function retryDelay(error: unknown, failures: number): { delay: number; detail: string } {
  if (error instanceof QuotaLowError) return { delay: QUOTA_PAUSE_MS, detail: 'quota' }
  if (error instanceof TiltifyHttpError && error.retryAfterMs !== null) {
    return {
      delay: Math.max(error.retryAfterMs, SECOND),
      detail: error.status === 429 ? 'rate-limited' : 'tiltify-error',
    }
  }
  return {
    delay: Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.min(failures - 1, 10)),
    detail: 'tiltify-error',
  }
}

/** The status error a task's failure shows as (null: failures don't show). */
function errorKeyFor(task: Task): MetaKey | null {
  if (task === 'subscribe') return META.subscribeError
  if (task === 'backfill' || task === 'gapfill' || task === 'reconcile') return META.syncError
  return null
}

export class TaskScheduler {
  constructor(private readonly store: CampaignStore) {}

  /** Earliest deadline -> the one Durable Object alarm (or none). */
  async schedule(): Promise<void> {
    const deadlines = TASKS.map((task) => this.store.getDeadline(task)).filter(
      (d): d is number => d !== null,
    )
    if (deadlines.length === 0) await this.store.storage.deleteAlarm()
    else await this.store.storage.setAlarm(Math.min(...deadlines))
  }

  /**
   * Pushes a due task's deadline out by TASK_LEASE_MS instead of clearing it: if the object is
   * evicted during the task's Tiltify call, the deadline (and the alarm) still bring it back.
   */
  lease(task: Task): number {
    const lease = Date.now() + TASK_LEASE_MS
    this.store.setDeadline(task, lease)
    return lease
  }

  /** The task finished: clear its deadline unless it set itself a new one. */
  release(task: Task, lease: number) {
    if (this.store.getDeadline(task) === lease) this.store.setDeadline(task, null)
  }

  /** A task failed: back off and record its status error. True when the status changed. */
  retryLater(task: Task, error: unknown): boolean {
    const failures = this.store.failures(task) + 1
    const { delay, detail } = retryDelay(error, failures)
    const campaignId = this.store.get(META.campaignId)
    if (error instanceof QuotaLowError) {
      console.warn(`[donation-reader] ${task} paused, Tiltify quota low`, campaignId)
    } else {
      console.error(
        `[donation-reader] ${task} failed, retry in ${delay} ms`,
        campaignId,
        loggableError(error),
      )
    }
    const errorKey = errorKeyFor(task)
    this.store.transaction(() => {
      this.store.setFailures(task, failures)
      this.store.setDeadline(task, Date.now() + delay)
      if (errorKey) this.store.set(errorKey, detail)
    })
    return errorKey !== null
  }

  /** A task succeeded: reset its back-off and clear its status error. True when one was cleared. */
  clearFailure(task: Task): boolean {
    this.store.setFailures(task, null)
    const errorKey = errorKeyFor(task)
    if (!errorKey || this.store.get(errorKey) === null) return false
    this.store.set(errorKey, null)
    return true
  }
}
