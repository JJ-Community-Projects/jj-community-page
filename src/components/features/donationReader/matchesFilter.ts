import type {
  DonationFilter,
  DonationRow,
} from '../../../lib/schema/donationReader.ts'

// The list filter on the client, for donations that arrive on the live feed: the same semantics as
// the campaign object's SQL (amount range on the converted amount, inclusive completed_at range,
// SQLite LIKE / TRIM quirks), so a live row shows up exactly when a refetch would return it.

const ISO_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/i

/**
 * The stored timestamp form: UTC with six fraction digits (`2026-12-05T15:03:17.499094Z`), so
 * text order is time order. No zone = UTC. Null for anything unreadable.
 */
export function normalizeTimestamp(
  value: string | null | undefined,
): string | null {
  if (!value) return null
  const match = ISO_TIMESTAMP.exec(value.trim())
  if (!match) return null
  const [, date, time, fraction = '', zone = 'Z'] = match
  const micros = fraction.padEnd(6, '0').slice(0, 6)
  if (zone.toUpperCase() === 'Z') {
    if (Number.isNaN(Date.parse(`${date}T${time}Z`))) return null
    return `${date}T${time}.${micros}Z`
  }
  const offset = zone.includes(':')
    ? zone
    : `${zone.slice(0, 3)}:${zone.slice(3)}`
  const ms = Date.parse(`${date}T${time}${offset}`)
  if (Number.isNaN(ms)) return null
  return `${new Date(ms).toISOString().slice(0, 19)}.${micros}Z`
}

/** SQLite's LIKE folds ASCII letters only. */
const foldAscii = (text: string) =>
  text.replace(/[A-Z]/g, (c) => c.toLowerCase())

/** SQLite's TRIM strips spaces only (not tabs or newlines). */
const trimSpaces = (text: string) => text.replace(/^ +| +$/g, '')

const hasComment = (row: DonationRow) =>
  row.donorComment !== null && trimSpaces(row.donorComment) !== ''

/** `true` = must have it, `false` = must not have it, unset = either. */
const flagOk = (wanted: boolean | undefined, actual: boolean) =>
  wanted === undefined || wanted === actual

/** Whether the list query with `filter` would return `row`. */
export function matchesFilter(row: DonationRow, filter: DonationFilter): boolean {
  if (filter.amountMin !== undefined && row.amountCmpMinor < filter.amountMin)
    return false
  if (filter.amountMax !== undefined && row.amountCmpMinor > filter.amountMax)
    return false

  const from = normalizeTimestamp(filter.from)
  const to = normalizeTimestamp(filter.to)
  if (from || to) {
    const completed = normalizeTimestamp(row.completedAt) ?? row.completedAt
    if (from && completed < from) return false
    if (to && completed > to) return false
  }

  if (!flagOk(filter.hasComment, hasComment(row))) return false

  const q = filter.q?.trim()
  if (q) {
    const needle = foldAscii(q)
    const inName = foldAscii(row.donorName).includes(needle)
    const inComment = foldAscii(row.donorComment ?? '').includes(needle)
    if (!inName && !inComment) return false
  }

  if (!flagOk(filter.hasReward, row.rewardIds.length > 0)) return false
  if (!flagOk(filter.hasPoll, row.pollId !== null)) return false
  if (!flagOk(filter.hasTarget, row.targetId !== null)) return false
  if (!flagOk(filter.hasMatch, row.hasMatch)) return false

  if (
    filter.memberCampaignId !== undefined &&
    row.campaignId !== filter.memberCampaignId
  )
    return false

  if (filter.unreadOnly && row.readBy !== null) return false
  return true
}
