import {
  TiltifyDonationWireSchema,
  type TiltifyDonationWire,
} from '../../schema/donationReader.ts'
import { apiPath, fetchPage, MAX_PAGE_LIMIT, type TiltifyPage } from './http.ts'

export type ListFactDonationsOptions = {
  /** ISO 8601; only donations completed after this moment. */
  completedAfter?: string
  /** ISO 8601; only donations completed before this moment. */
  completedBefore?: string
  /** Cursor from a previous page's `nextCursor`. */
  after?: string
  /** 1..100, default 100. */
  limit?: number
}

/**
 * One page of `GET /api/public/facts/{fact_id}/donations` (personal and team campaigns alike).
 * The sort order is undocumented: callers must page the whole chain (`nextCursor` until null or
 * an empty page) and never assume newest-first.
 */
export function listFactDonations(
  token: string,
  factId: string,
  opts: ListFactDonationsOptions = {},
): Promise<TiltifyPage<TiltifyDonationWire>> {
  const requested = Math.trunc(opts.limit ?? MAX_PAGE_LIMIT)
  const limit = Number.isFinite(requested)
    ? Math.min(MAX_PAGE_LIMIT, Math.max(1, requested))
    : MAX_PAGE_LIMIT
  return fetchPage(
    token,
    apiPath('api', 'public', 'facts', factId, 'donations'),
    TiltifyDonationWireSchema,
    {
      completed_after: opts.completedAfter,
      completed_before: opts.completedBefore,
      after: opts.after,
      limit,
    },
  )
}
