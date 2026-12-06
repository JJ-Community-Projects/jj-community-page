import type {
  DonationReaderMatch,
  TiltifyDonationMatchWire,
} from '../../lib/schema/donationReader.ts'
import { toMinorUnits } from '../../lib/services/donationAmount.ts'
import { META } from './constants.ts'
import { normalizeTimestamp } from './rows.ts'
import type { CampaignStore } from './storage.ts'

// The campaign's donation matches, kept as JSON in `meta` (META.matches; a handful at a time).
// Sources: the REST list of active matches (authoritative, replaces the set) and the matches
// a new live donation carries (fresher progress between two fetches). A copy never replaces a
// newer one (`updatedAt`). Backfill and gap-fill pages are never used: their matches are frozen at
// the time of each old donation.
//
// Tiltify fields (live payloads): `pledged_amount` is the cap, `total_amount_raised` what was
// raised while the match runs (two concurrent matches report the same), `ends_at` the deadline,
// `inserted_at` the start. `starts_at` is NOT the start (it equals `ends_at`).

export type StoredMatch = {
  id: string
  matchedBy: string
  currency: string
  pledgedMinor: number
  raisedMinor: number
  active: boolean
  completedAt: string | null
  startedAt: string | null
  endsAt: string | null
  /** Normalized; how current this copy is. */
  updatedAt: string
}

/** One wire match as stored; null when it lacks an id or a readable pledge. */
export function toStoredMatch(
  m: TiltifyDonationMatchWire,
  fallbackUpdatedAt: string,
): StoredMatch | null {
  const pledged = m.pledged_amount ?? m.amount
  if (!m.id || !pledged) return null
  const currency = pledged.currency.trim().toUpperCase()
  let pledgedMinor: number
  let raisedMinor = 0
  try {
    pledgedMinor = toMinorUnits(pledged.value, currency)
    const raised = m.total_amount_raised
    if (raised && raised.currency.trim().toUpperCase() === currency) {
      raisedMinor = toMinorUnits(raised.value, currency)
    }
  } catch {
    return null
  }
  return {
    id: m.id,
    matchedBy: m.matched_by?.trim() || 'Anonymous',
    currency,
    pledgedMinor: Math.max(0, pledgedMinor),
    raisedMinor: Math.max(0, raisedMinor),
    active: m.active !== false,
    completedAt: normalizeTimestamp(m.completed_at),
    startedAt: normalizeTimestamp(m.inserted_at),
    endsAt: normalizeTimestamp(m.ends_at),
    updatedAt: normalizeTimestamp(m.updated_at) ?? fallbackUpdatedAt,
  }
}

const isStoredMatch = (value: unknown): value is StoredMatch =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as StoredMatch).id === 'string' &&
  typeof (value as StoredMatch).pledgedMinor === 'number' &&
  typeof (value as StoredMatch).updatedAt === 'string'

/** The stored matches; anything unreadable reads as none. */
export function readMatches(store: CampaignStore): StoredMatch[] {
  const raw = store.get(META.matches)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isStoredMatch) : []
  } catch {
    return []
  }
}

function writeMatches(store: CampaignStore, matches: Iterable<StoredMatch>) {
  const list = [...matches]
  store.set(META.matches, list.length > 0 ? JSON.stringify(list) : null)
}

/** Keeps the newer copy (ties: the incoming one). */
const newer = (current: StoredMatch | undefined, next: StoredMatch) =>
  current && current.updatedAt > next.updatedAt ? current : next

/**
 * The REST list of active matches replaces the set: matches not in it have ended. A stored copy
 * newer than the listed one (a live donation since) keeps its progress.
 */
export function replaceMatches(
  store: CampaignStore,
  wire: TiltifyDonationMatchWire[],
  fetchedAt: string,
) {
  const current = new Map(readMatches(store).map((m) => [m.id, m]))
  const next = new Map<string, StoredMatch>()
  for (const m of wire) {
    const parsed = toStoredMatch(m, fetchedAt)
    if (parsed) next.set(parsed.id, newer(current.get(parsed.id), parsed))
  }
  writeMatches(store, next.values())
}

/** The matches a new live donation carries: added or updated, never made older. */
export function mergeMatches(
  store: CampaignStore,
  wire: TiltifyDonationMatchWire[],
  generatedAt: string,
) {
  if (wire.length === 0) return
  const current = new Map(readMatches(store).map((m) => [m.id, m]))
  let changed = false
  for (const m of wire) {
    const parsed = toStoredMatch(m, generatedAt)
    if (!parsed) continue
    const kept = newer(current.get(parsed.id), parsed)
    if (kept === parsed) {
      current.set(parsed.id, parsed)
      changed = true
    }
  }
  if (changed) writeMatches(store, current.values())
}

/** Running now (active, not completed, not past its end), ending soonest first. */
export function activeMatches(matches: StoredMatch[], now: string): DonationReaderMatch[] {
  return matches
    .filter((m) => m.active && m.completedAt === null && (m.endsAt === null || m.endsAt > now))
    .sort((a, b) => (a.endsAt ?? '￿').localeCompare(b.endsAt ?? '￿') || a.id.localeCompare(b.id))
    .map((m) => ({
      id: m.id,
      matchedBy: m.matchedBy,
      currency: m.currency,
      pledgedMinor: m.pledgedMinor,
      matchedMinor: Math.min(m.raisedMinor, m.pledgedMinor),
      startedAt: m.startedAt,
      endsAt: m.endsAt,
    }))
}
