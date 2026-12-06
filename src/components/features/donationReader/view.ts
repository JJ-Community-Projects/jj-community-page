import type {
  DonationFilter,
  DonationPageSize,
  DonationReaderPrefs,
  DonationSort,
} from '../../../lib/schema/donationReader.ts'

// Reader view (sort, filter, show read, page size, overview) and its saved form in the user's prefs.

export const SORTS: DonationSort[] = ['newest', 'oldest', 'amountDesc', 'amountAsc']

export const SORT_LABELS: Record<DonationSort, string> = {
  newest: 'Newest',
  oldest: 'Oldest',
  amountDesc: 'Highest amount',
  amountAsc: 'Lowest amount',
}

export const PAGE_SIZES: DonationPageSize[] = [10, 20, 50]

export const DEFAULT_PAGE_SIZE: DonationPageSize = 50

/** "Per page" shows only when the list has more rows than the smallest page. */
export const showsPageSize = (total: number) => total > PAGE_SIZES[0]

/** Accepts a saved view's number or the control's string; anything else is the default. */
export function toPageSize(value: unknown): DonationPageSize {
  const n = typeof value === 'string' ? Number(value) : value
  return PAGE_SIZES.find((size) => size === n) ?? DEFAULT_PAGE_SIZE
}

export type TimeRange = 'all' | 'hour' | 'today' | 'custom'

export const TIME_RANGES: TimeRange[] = ['all', 'hour', 'today', 'custom']

export const TIME_RANGE_LABELS: Record<TimeRange, string> = {
  all: 'All time',
  hour: 'Last hour',
  today: 'Today',
  custom: 'Custom',
}

/** On/off filters, only ever set to true (off = unset). `unreadOnly` follows `showRead` instead. */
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
  /** Never `unreadOnly`. */
  filter: DonationFilter
  range: TimeRange
  /** Off by default: the list holds what is still to read. */
  showRead: boolean
  pageSize: DonationPageSize
  /** The overview above the list; on by default. */
  showOverview: boolean
}

export const DEFAULT_VIEW: ReaderView = {
  sort: 'newest',
  filter: {},
  range: 'all',
  showRead: false,
  pageSize: DEFAULT_PAGE_SIZE,
  showOverview: true,
}

/** Drops unset values, empty text, off toggles and `unreadOnly`; key count is the Filters badge. */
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

/** The read toggle doesn't count. */
export const countFilters = (filter: DonationFilter) => Object.keys(cleanFilter(filter)).length

/** Query filter: the visitor's filters, unread only unless `showRead`. */
export function listFilter(view: Pick<ReaderView, 'filter' | 'showRead'>): DonationFilter {
  const filter = cleanFilter(view.filter)
  if (!view.showRead) filter.unreadOnly = true
  return filter
}

/** Local midnight, as ISO. */
export const startOfToday = (now = new Date()) => {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  return start.toISOString()
}

export const oneHourAgo = (now = Date.now()) =>
  new Date(now - 3_600_000).toISOString()

/**
 * No search text, member campaign (campaign-specific) or relative range (stale tomorrow).
 * `unreadOnly` always written (false = read shown); page size only when not the default;
 * `hideOverview` only when hidden.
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
  const saved: NonNullable<DonationReaderPrefs['view']> = { sort: view.sort, filter }
  if (view.pageSize !== DEFAULT_PAGE_SIZE) saved.pageSize = view.pageSize
  if (!view.showOverview) saved.hideOverview = true
  return saved
}

/**
 * A saved time range is custom. Only explicit `unreadOnly: false` shows read donations, so older
 * views without it open unread only. Missing/unknown page size is the default; the overview shows
 * unless `hideOverview` is true.
 */
export function fromSavedView(saved: DonationReaderPrefs['view']): ReaderView {
  if (!saved) return DEFAULT_VIEW
  const filter = cleanFilter({ ...saved.filter, q: undefined, memberCampaignId: undefined })
  return {
    sort: saved.sort,
    filter,
    range: filter.from || filter.to ? 'custom' : 'all',
    showRead: saved.filter.unreadOnly === false,
    pageSize: toPageSize(saved.pageSize),
    showOverview: saved.hideOverview !== true,
  }
}

/** ISO -> `datetime-local` value (local time, minutes). */
export function toLocalInput(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** `datetime-local` value (local, no zone) -> UTC ISO; undefined when empty or invalid. */
export function fromLocalInput(value: string, endOfMinute = false): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  if (endOfMinute) date.setSeconds(59, 999)
  return date.toISOString()
}
