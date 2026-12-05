import { z } from 'zod/v4'
import { tiltifyListEnvelopeSchema } from '../../schema/donationReader.ts'

// Shared request helper for the Tiltify v5 API: bearer token, quota headers, Zod validation and
// error mapping. Never logs: errors are thrown with the status, the endpoint path and (for a
// validation failure) the failing field paths, never a payload, token or donor data. Callers log.

export const TILTIFY_API_BASE = 'https://v5api.tiltify.com'

/** Wait before the one in-call retry (5xx or network error only). */
export const RETRY_DELAY_MS = 500
/** A 5xx with a longer Retry-After is not retried in-call; the caller reschedules. */
const MAX_IN_CALL_RETRY_AFTER_MS = 1_000
/** Default wait after a 429 without a usable Retry-After. */
export const DEFAULT_429_RETRY_MS = 60_000
/** Largest page Tiltify serves. */
export const MAX_PAGE_LIMIT = 100
/** Hard stop for the list helpers that follow a whole cursor chain. */
export const MAX_PAGES = 20

/** Remaining Tiltify quota, per app (shared with the rest of the site). Null when not sent. */
export type TiltifyQuota = { hourRemaining: number | null; dayRemaining: number | null }

/** Below this hourly remainder, background work (backfill) should pause. */
export const QUOTA_LOW_HOURLY = 1000

/**
 * Parses `x-quota-remaining: "hour";n=7183, "day";n=127996` (one header or several, which
 * `Headers.get` joins with ", "). Unknown or malformed parts are ignored.
 */
export function parseQuota(headers: Headers): TiltifyQuota {
  const quota: TiltifyQuota = { hourRemaining: null, dayRemaining: null }
  const raw = headers.get('x-quota-remaining')
  if (!raw) return quota
  for (const part of raw.split(',')) {
    const match = /^\s*"?([a-z]+)"?\s*;\s*n\s*=\s*(\d+)\s*$/i.exec(part)
    if (!match) continue
    const n = Number(match[2])
    if (!Number.isSafeInteger(n)) continue
    const window = match[1].toLowerCase()
    if (window === 'hour') quota.hourRemaining = n
    else if (window === 'day') quota.dayRemaining = n
  }
  return quota
}

export function isQuotaLow(q: TiltifyQuota, threshold = QUOTA_LOW_HOURLY): boolean {
  return q.hourRemaining !== null && q.hourRemaining < threshold
}

/** `Retry-After` in ms: delay-seconds or an HTTP date. Null when absent or unreadable. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null
  const v = value.trim()
  if (/^\d+$/.test(v)) return Number(v) * 1000
  // an HTTP date has a day/month name; without one Date.parse would read "-5" as a year
  if (!/[a-z]/i.test(v)) return null
  const at = Date.parse(v)
  if (Number.isNaN(at)) return null
  return Math.max(0, at - now)
}

/**
 * A failed Tiltify call. `status` is the HTTP status, or 0 for a network error, an unreadable
 * body or a response that failed validation. `retryAfterMs` is set for 429 (and 5xx with a
 * Retry-After header). `path` is the endpoint path, without the query string.
 */
export class TiltifyHttpError extends Error {
  status: number
  retryAfterMs: number | null
  path: string

  constructor(status: number, path: string, retryAfterMs: number | null = null, detail?: string) {
    super(`Tiltify ${path}: ${detail ?? `HTTP ${status}`}`)
    this.name = 'TiltifyHttpError'
    this.status = status
    this.retryAfterMs = retryAfterMs
    this.path = path
  }
}

/** One page of a cursor-paginated list. `nextCursor` is null on the last page. */
export type TiltifyPage<T> = { data: T[]; nextCursor: string | null; quota: TiltifyQuota }

type Query = Record<string, string | number | undefined>

export type TiltifyRequestOptions = {
  method?: 'GET' | 'PUT' | 'POST' | 'DELETE'
  query?: Query
  body?: unknown
  /** Return a 404 response instead of throwing (the body is discarded). */
  allow404?: boolean
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** `/a/{id}/b` path segments, each `encodeURIComponent`-ed. */
export function apiPath(...segments: string[]): string {
  return '/' + segments.map((s) => encodeURIComponent(s)).join('/')
}

function buildUrl(path: string, query?: Query): string {
  const url = new URL(path, TILTIFY_API_BASE)
  if (query) {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, String(value))
    }
    url.search = params.toString()
  }
  return url.toString()
}

function errorFor(res: Response, path: string): TiltifyHttpError {
  const retryAfter = parseRetryAfter(res.headers.get('retry-after'))
  if (res.status === 429) {
    return new TiltifyHttpError(429, path, retryAfter ?? DEFAULT_429_RETRY_MS)
  }
  return new TiltifyHttpError(res.status, path, res.status >= 500 ? retryAfter : null)
}

/** Releases a body we don't read. Safe to call twice. */
export async function discardBody(res: Response) {
  try {
    await res.body?.cancel()
  } catch {
    // already consumed or closed
  }
}

/**
 * Sends one request. Retries once after RETRY_DELAY_MS on a network error or a 5xx (unless its
 * Retry-After is long); never retries a 4xx. Resolves with an OK response (or a 404 with
 * `allow404`), else throws a TiltifyHttpError.
 */
export async function tiltifyRequest(
  token: string,
  path: string,
  opts: TiltifyRequestOptions = {},
): Promise<{ res: Response; quota: TiltifyQuota }> {
  const method = opts.method ?? 'GET'
  const url = buildUrl(path, opts.query)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  }
  let body: string | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  for (let attempt = 0; ; attempt++) {
    const last = attempt >= 1
    let res: Response
    try {
      res = await fetch(url, { method, headers, body })
    } catch {
      if (last) throw new TiltifyHttpError(0, path, null, 'network error')
      await sleep(RETRY_DELAY_MS)
      continue
    }

    if (res.ok) return { res, quota: parseQuota(res.headers) }
    if (res.status === 404 && opts.allow404) {
      await discardBody(res)
      return { res, quota: parseQuota(res.headers) }
    }

    const error = errorFor(res, path)
    await discardBody(res)
    const retryable =
      res.status >= 500 &&
      !last &&
      (error.retryAfterMs === null || error.retryAfterMs <= MAX_IN_CALL_RETRY_AFTER_MS)
    if (!retryable) throw error
    await sleep(RETRY_DELAY_MS)
  }
}

/** Reads and validates a JSON body. Throws a status-0 TiltifyHttpError naming only field paths. */
export async function readJson<S extends z.ZodType>(
  res: Response,
  schema: S,
  path: string,
): Promise<z.infer<S>> {
  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new TiltifyHttpError(0, path, null, 'unreadable JSON body')
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    const fields = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || '(root)'}:${issue.code}`)
      .join(', ')
    throw new TiltifyHttpError(0, path, null, `invalid response (${fields})`)
  }
  return parsed.data
}

/** One page of a cursor-paginated list endpoint. */
export async function fetchPage<S extends z.ZodType>(
  token: string,
  path: string,
  itemSchema: S,
  query: Query = {},
): Promise<TiltifyPage<z.infer<S>>> {
  const { res, quota } = await tiltifyRequest(token, path, { query })
  // Items are checked one by one: a single malformed item is dropped instead of failing the
  // page, which would stall a cursor chain (backfill) on it forever.
  const envelope = await readJson(res, tiltifyListEnvelopeSchema(z.unknown()), path)
  const data: z.infer<S>[] = []
  for (const item of envelope.data) {
    const parsed = itemSchema.safeParse(item)
    if (parsed.success) data.push(parsed.data)
  }
  const after = envelope.metadata?.after
  return {
    data,
    nextCursor: typeof after === 'string' && after !== '' ? after : null,
    quota,
  }
}

/**
 * Follows a cursor chain from the first page: stops at a null cursor, an empty page or
 * `maxPages`. Pages of MAX_PAGE_LIMIT items to save quota.
 */
export async function fetchAllPages<S extends z.ZodType>(
  token: string,
  path: string,
  itemSchema: S,
  query: Query = {},
  maxPages = MAX_PAGES,
): Promise<z.infer<S>[]> {
  const items: z.infer<S>[] = []
  let after: string | undefined
  for (let page = 0; page < maxPages; page++) {
    const result = await fetchPage(token, path, itemSchema, {
      ...query,
      limit: MAX_PAGE_LIMIT,
      after,
    })
    items.push(...result.data)
    if (result.data.length === 0 || result.nextCursor === null) break
    after = result.nextCursor
  }
  return items
}
