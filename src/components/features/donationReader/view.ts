import type {
  DonationFilter,
  DonationReaderPrefs,
  DonationSort,
} from '../../../lib/schema/donationReader.ts'

// The reader's view (sort + filter + read donations shown or not) and how it is saved in the
// user's prefs.

export const SORTS: DonationSort[] = ['newest', 'oldest', 'amountDesc', 'amountAsc']

export const SORT_LABELS: Record<DonationSort, string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  amountDesc: 'Highest amount',
  amountAsc: 'Lowest amount',
}

export type TimeRange = 'all' | 'hour' | 'today' | 'custom'

export const TIME_RANGES: TimeRange[] = ['all', 'hour', 'today', 'custom']

export const TIME_RANGE_LABELS: Record<TimeRange, string> = {
  all: 'All time',
  hour: 'Last hour',
  today: 'Today',
  custom: 'Custom',
}

/**
 * The on/off filters; the UI only sets them to true (off = unset). `unreadOnly` isn't one of them:
 * it follows `showRead` (see `listFilter`).
 */
export const TOGGLES = [
  ['hasComment', 'Has comment'],
  ['hasReward', 'Has reward'],
  ['hasPoll', 'Has poll'],
  ['hasTarget', 'Has target'],
  ['hasMatch', 'Matched'],
] as const satisfies readonly (readonly [keyof DonationFilter, string])[]

export type ToggleKey = (typeof TOGGLES)[number][0]

export type ReaderView = {
  sort: DonationSort
  /** The visitor's filters (never `unreadOnly`). */
  filter: DonationFilter
  range: TimeRange
  /** Read donations are listed too; off by default (the list holds what is still to read). */
  showRead: boolean
}

export const DEFAULT_VIEW: ReaderView = {
  sort: 'newest',
  filter: {},
  range: 'all',
  showRead: false,
}

/**
 * Without unset values, empty text, off toggles and `unreadOnly`: the visitor's filters, as a
 * stable object (their count is the Filters badge).
 */
export function cleanFilter(filter: DonationFilter): DonationFilter {
  const out: DonationFilter = {}
  if (filter.amountMin !== undefined) out.amountMin = filter.amountMin
  if (filter.amountMax !== undefined) out.amountMax = filter.amountMax
  if (filter.from) out.from = filter.from
  if (filter.to) out.to = filter.to
  const q = filter.q?.trim()
  if (q) out.q = q.slice(0, 100)
  for (const [key] of TOGGLES) if (filter[key]) out[key] = true
  if (filter.memberCampaignId) out.memberCampaignId = filter.memberCampaignId
  return out
}

/** How many filters the visitor set (the read toggle isn't one). */
export const countFilters = (filter: DonationFilter) => Object.keys(cleanFilter(filter)).length

/** The filter the list is queried with: the visitor's filters, unread only unless `showRead`. */
export function listFilter(view: Pick<ReaderView, 'filter' | 'showRead'>): DonationFilter {
  const filter = cleanFilter(view.filter)
  if (!view.showRead) filter.unreadOnly = true
  return filter
}

/** The first moment of today, local time, as ISO. */
export const startOfToday = (now = new Date()) => {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return start.toISOString()
}

export const oneHourAgo = (now = Date.now()) =>
  new Date(now - 3_600_000).toISOString()

/**
 * What goes into the prefs: no search text, no member campaign (it belongs to one campaign) and
 * no relative time range ("Last hour" saved as a fixed time would be wrong tomorrow). The read
 * choice is always written out (`unreadOnly: false` = read donations shown).
 */
export function toSavedView(view: ReaderView): NonNullable<DonationReaderPrefs['view']> {
  const filter = cleanFilter(view.filter)
  delete filter.q
  delete filter.memberCampaignId
  if (view.range !== 'custom') {
    delete filter.from
    delete filter.to
  }
  filter.unreadOnly = !view.showRead
  return { sort: view.sort, filter }
}

/**
 * A saved view back to the UI state; a saved time range is a custom one. Only an explicit
 * `unreadOnly: false` shows read donations: views saved before the toggle existed (no
 * `unreadOnly`) open unread only, like a new reader.
 */
export function fromSavedView(saved: DonationReaderPrefs['view']): ReaderView {
  if (!saved) return DEFAULT_VIEW
  const filter = cleanFilter({ ...saved.filter, q: undefined, memberCampaignId: undefined })
  return {
    sort: saved.sort,
    filter,
    range: filter.from || filter.to ? 'custom' : 'all',
    showRead: saved.filter.unreadOnly === false,
  }
}

/** ISO -> the value of a `datetime-local` input (local time, minutes). */
export function toLocalInput(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** A `datetime-local` value (local, no zone) -> ISO in UTC; undefined when empty or unreadable. */
export function fromLocalInput(value: string, endOfMinute = false): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  if (endOfMinute) date.setSeconds(59, 999)
  return date.toISOString()
}
