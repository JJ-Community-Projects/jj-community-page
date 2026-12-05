import type { z } from 'zod/v4'
import type {
  DonationListQuerySchema,
  DonationSort,
} from '../../lib/schema/donationReader.ts'
import { normalizeTimestamp, type DonationDbRow } from './rows.ts'

// The reader's list query as SQL over the campaign object's `donations` table: filters, sort,
// keyset or offset pagination and the matching count. Bound parameters only; the only text spliced in comes from the fixed
// SORTS table below.

export type ParsedListQuery = z.output<typeof DonationListQuerySchema>

const SORTS = {
  newest: { column: 'd.completed_at', dir: 'DESC', after: '<', key: 'completed_at' },
  oldest: { column: 'd.completed_at', dir: 'ASC', after: '>', key: 'completed_at' },
  amountDesc: { column: 'd.amount_cmp_minor', dir: 'DESC', after: '<', key: 'amount_cmp_minor' },
  amountAsc: { column: 'd.amount_cmp_minor', dir: 'ASC', after: '>', key: 'amount_cmp_minor' },
} as const satisfies Record<DonationSort, unknown>

type Cursor = { s: DonationSort; k: string | number; id: string }

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(text: string): string {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)))
}

/** The opaque cursor after `row` in `sort` order: its sort key and id. */
export function encodeCursor(sort: DonationSort, row: DonationDbRow): string {
  const cursor: Cursor = { s: sort, k: row[SORTS[sort].key], id: row.id }
  return toBase64Url(JSON.stringify(cursor))
}

/** The cursor's key and id, or null for a missing, malformed or other-sort cursor. */
export function decodeCursor(
  sort: DonationSort,
  raw: string | undefined,
): { k: string | number; id: string } | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(fromBase64Url(raw)) as Partial<Cursor>
    if (parsed.s !== sort) return null
    if (typeof parsed.id !== 'string' || parsed.id === '' || parsed.id.length > 64) return null
    const numeric = SORTS[sort].key === 'amount_cmp_minor'
    if (numeric ? !Number.isSafeInteger(parsed.k) : typeof parsed.k !== 'string') return null
    return { k: parsed.k as string | number, id: parsed.id }
  } catch {
    return null
  }
}

/** `%`, `_` and `\` matched literally (with `ESCAPE '\'`). */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`)
}

const HAS_COMMENT = "(d.donor_comment IS NOT NULL AND TRIM(d.donor_comment) <> '')"

/** `condition` for true, its negation for false, nothing when unset. */
function flag(where: string[], value: boolean | undefined, condition: string) {
  if (value === true) where.push(condition)
  else if (value === false) where.push(`NOT ${condition}`)
}

/** The error message `buildListSql` throws for an unreadable cursor (the oRPC layer maps it). */
export const INVALID_CURSOR = 'invalid-cursor'

type Where = { where: string[]; params: (string | number)[] }

/** The filter as WHERE conditions with their bound parameters (shared by the page and the count). */
function filterWhere(query: ParsedListQuery): Where {
  const { filter } = query
  const where: string[] = []
  const params: (string | number)[] = []

  if (filter.amountMin !== undefined) {
    where.push('d.amount_cmp_minor >= ?')
    params.push(filter.amountMin)
  }
  if (filter.amountMax !== undefined) {
    where.push('d.amount_cmp_minor <= ?')
    params.push(filter.amountMax)
  }
  const from = normalizeTimestamp(filter.from)
  if (from) {
    where.push('d.completed_at >= ?')
    params.push(from)
  }
  const to = normalizeTimestamp(filter.to)
  if (to) {
    where.push('d.completed_at <= ?')
    params.push(to)
  }
  flag(where, filter.hasComment, HAS_COMMENT)
  const q = filter.q?.trim()
  if (q) {
    const pattern = `%${escapeLike(q)}%`
    where.push(
      "(d.donor_name LIKE ? ESCAPE '\\' OR COALESCE(d.donor_comment, '') LIKE ? ESCAPE '\\')",
    )
    params.push(pattern, pattern)
  }
  flag(where, filter.hasReward, '(d.reward_ids IS NOT NULL)')
  flag(where, filter.hasPoll, '(d.poll_id IS NOT NULL)')
  flag(where, filter.hasTarget, '(d.target_id IS NOT NULL)')
  flag(where, filter.hasMatch, '(d.has_match = 1)')
  if (filter.memberCampaignId !== undefined) {
    where.push('d.campaign_id = ?')
    params.push(filter.memberCampaignId)
  }
  if (filter.unreadOnly) where.push('r.donation_id IS NULL')
  return { where, params }
}

const FROM = 'FROM donations d LEFT JOIN read_marks r ON r.donation_id = d.id'

const whereClause = (where: string[]) =>
  where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

/**
 * SELECT for one page; `limit` rows at most (the caller asks for one more to see if more exist).
 * With `offset` it pages by `LIMIT ? OFFSET ?` and ignores `cursor`; else by keyset after the
 * cursor. Throws `Error(INVALID_CURSOR)` for a malformed cursor or one made for another sort.
 */
export function buildListSql(
  query: ParsedListQuery,
  limit: number,
): { sql: string; params: (string | number)[] } {
  const sort = SORTS[query.sort]
  const { where, params } = filterWhere(query)
  const offset = query.offset

  if (offset === undefined) {
    const cursor = decodeCursor(query.sort, query.cursor)
    // A cursor we can't read (or one from another sort) is the caller's mistake, not page 1
    if (query.cursor && !cursor) throw new Error(INVALID_CURSOR)
    if (cursor) {
      where.push(
        `(${sort.column} ${sort.after} ? OR (${sort.column} = ? AND d.id ${sort.after} ?))`,
      )
      params.push(cursor.k, cursor.k, cursor.id)
    }
  }

  const sql = [
    'SELECT d.*, r.read_by_user_id AS read_by, r.read_at AS read_at',
    FROM,
    whereClause(where),
    // The id breaks ties, so the order (and every offset into it) is stable
    `ORDER BY ${sort.column} ${sort.dir}, d.id ${sort.dir}`,
    offset === undefined ? 'LIMIT ?' : 'LIMIT ? OFFSET ?',
  ]
    .filter(Boolean)
    .join(' ')
  params.push(limit)
  if (offset !== undefined) params.push(offset)
  return { sql, params }
}

/** COUNT of the rows matching the filter (no cursor, no offset): the list's `total`. */
export function buildCountSql(query: ParsedListQuery): {
  sql: string
  params: (string | number)[]
} {
  const { where, params } = filterWhere(query)
  const sql = ['SELECT COUNT(*) AS n', FROM, whereClause(where)].filter(Boolean).join(' ')
  return { sql, params }
}
