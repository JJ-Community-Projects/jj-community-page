import type {
  DonationRow,
  TiltifyDonationWire,
} from '../../lib/schema/donationReader.ts'
import { currencyExponent, toMinorUnits } from '../../lib/services/donationAmount.ts'

// Mapping between Tiltify's donation wire shape, the campaign object's `donations` table and the
// reader's DonationRow. Pure functions, no storage access.

/** A row of the `donations` table. */
export type DonationDbRow = {
  id: string
  legacy_id: number | null
  campaign_id: string | null
  team_event_id: string | null
  amount_minor: number
  currency: string
  amount_cmp_minor: number
  donor_name: string
  donor_comment: string | null
  completed_at: string
  reward_ids: string | null
  poll_id: string | null
  poll_option_id: string | null
  target_id: string | null
  has_match: number
  sustained: number
  facts: string | null
  /** 1 when amount_cmp_minor was stored without an exchange rate (rate 1); fixed once one arrives. */
  fx_estimated: number
  /**
   * How current the stored fields are (normalized timestamp): a webhook's `meta.generated_at`,
   * or the REST fetch time minus REST_LAG_MS. An older source never overwrites a newer one.
   */
  source_at: string | null
  first_seen_at: number
  updated_at: number
}

/** A donation row joined with its read mark. */
export type DonationListDbRow = DonationDbRow & {
  read_by: number | null
  read_at: number | null
}

/** The columns an upsert writes from the donation itself: everything but the bookkeeping. */
export type DonationFields = Omit<
  DonationDbRow,
  'source_at' | 'first_seen_at' | 'updated_at'
>

export const DONATION_FIELD_NAMES = [
  'id',
  'legacy_id',
  'campaign_id',
  'team_event_id',
  'amount_minor',
  'currency',
  'amount_cmp_minor',
  'donor_name',
  'donor_comment',
  'completed_at',
  'reward_ids',
  'poll_id',
  'poll_option_id',
  'target_id',
  'has_match',
  'sustained',
  'facts',
  'fx_estimated',
] as const satisfies readonly (keyof DonationFields)[]

const ISO_TIMESTAMP =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/i

/**
 * One fixed form for every stored or compared timestamp: UTC with six fraction digits
 * (`2026-12-05T15:03:17.499094Z`), so text order is time order. Tiltify sends microseconds,
 * clients send milliseconds or none; without this `…17Z` would sort after `…17.4Z`. A timestamp
 * without a zone is read as UTC. Null for anything unreadable.
 */
export function normalizeTimestamp(value: string | null | undefined): string | null {
  if (!value) return null
  const match = ISO_TIMESTAMP.exec(value.trim())
  if (!match) return null
  const [, date, time, fraction = '', zone = 'Z'] = match
  const micros = fraction.padEnd(6, '0').slice(0, 6)
  if (zone.toUpperCase() === 'Z') {
    if (Number.isNaN(Date.parse(`${date}T${time}Z`))) return null
    return `${date}T${time}.${micros}Z`
  }
  const offset = zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`
  const ms = Date.parse(`${date}T${time}${offset}`)
  if (Number.isNaN(ms)) return null
  return `${new Date(ms).toISOString().slice(0, 19)}.${micros}Z`
}

/** Epoch ms -> the stored timestamp form. */
export function timestampFromMs(ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 23)}000Z`
}

/** A stored (normalized) timestamp -> epoch ms (microseconds dropped). */
export function timestampMs(normalized: string): number {
  return Date.parse(`${normalized.slice(0, 23)}Z`)
}

export type ParsedAmount = { minor: number; currency: string }

/** The donation's amount in minor units. Throws on an amount or currency we can't read. */
export function parseAmount(d: TiltifyDonationWire): ParsedAmount {
  const currency = d.amount.currency.trim().toUpperCase()
  return { minor: toMinorUnits(d.amount.value, currency), currency }
}

/**
 * Factor from minor units of `from` to minor units of `to`, with `rate` = units of `from` per
 * 1 `to` (what Frankfurter answers for `base=<to>&symbols=<from>`). Also used in SQL, so a
 * recomputed row matches one converted on ingest.
 */
export function fxFactor(from: string, to: string, rate: number): number {
  return 10 ** currencyExponent(to) / 10 ** currencyExponent(from) / rate
}

/** Minor units of `from` -> minor units of `to` (see fxFactor). */
export function convertMinor(
  minor: number,
  from: string,
  to: string,
  rate: number,
): number {
  if (from === to) return minor
  return Math.round(minor * fxFactor(from, to, rate))
}

/**
 * The table columns for a donation. `amountCmpMinor` is already converted; `fxEstimated` says
 * it was converted without a rate.
 */
export function donationFields(
  d: TiltifyDonationWire,
  amount: ParsedAmount,
  amountCmpMinor: number,
  fxEstimated: boolean,
  now: number,
): DonationFields {
  const rewardIds = [
    ...new Set(
      [...(d.reward_claims ?? []).map((claim) => claim.reward_id), d.reward_id].filter(
        (id): id is string => typeof id === 'string' && id !== '',
      ),
    ),
  ]
  const facts = (d.facts ?? []).map((fact) => ({
    id: fact.id,
    name: fact.name ?? null,
    usage_type: fact.usage_type ?? null,
  }))
  return {
    id: d.id,
    legacy_id: d.legacy_id ?? null,
    campaign_id: d.campaign_id ?? null,
    team_event_id: d.team_event_id ?? null,
    amount_minor: amount.minor,
    currency: amount.currency,
    amount_cmp_minor: amountCmpMinor,
    donor_name: d.donor_name,
    donor_comment: d.donor_comment ?? null,
    completed_at:
      normalizeTimestamp(d.completed_at) ??
      normalizeTimestamp(d.created_at) ??
      timestampFromMs(now),
    reward_ids: rewardIds.length > 0 ? JSON.stringify(rewardIds) : null,
    poll_id: d.poll_id ?? null,
    poll_option_id: d.poll_option_id ?? null,
    target_id: d.target_id ?? null,
    has_match: (d.donation_matches?.length ?? 0) > 0 ? 1 : 0,
    sustained: d.sustained ? 1 : 0,
    facts: facts.length > 0 ? JSON.stringify(facts) : null,
    fx_estimated: fxEstimated ? 1 : 0,
  }
}

/** Whether an upsert of `fields` would change the stored row. */
export function fieldsDiffer(existing: DonationDbRow, fields: DonationFields): boolean {
  return DONATION_FIELD_NAMES.some((name) => existing[name] !== fields[name])
}

function parseJsonArray(value: string | null): unknown[] {
  if (!value) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** The member campaign's name from the stored facts; null on the campaign's own donations. */
function memberCampaignName(
  row: DonationDbRow,
  ownCampaignId: string | null,
): string | null {
  if (!row.campaign_id || row.campaign_id === ownCampaignId) return null
  for (const fact of parseJsonArray(row.facts)) {
    if (
      fact &&
      typeof fact === 'object' &&
      (fact as { id?: unknown }).id === row.campaign_id
    ) {
      const name = (fact as { name?: unknown }).name
      return typeof name === 'string' ? name : null
    }
  }
  return null
}

export function fromDbRow(
  row: DonationListDbRow,
  ownCampaignId: string | null,
): DonationRow {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    memberCampaignName: memberCampaignName(row, ownCampaignId),
    amountMinor: row.amount_minor,
    currency: row.currency,
    amountCmpMinor: row.amount_cmp_minor,
    donorName: row.donor_name,
    donorComment: row.donor_comment,
    completedAt: row.completed_at,
    rewardIds: parseJsonArray(row.reward_ids).filter(
      (id): id is string => typeof id === 'string',
    ),
    pollId: row.poll_id,
    pollOptionId: row.poll_option_id,
    targetId: row.target_id,
    hasMatch: row.has_match === 1,
    sustained: row.sustained === 1,
    readBy: row.read_by,
    readAt: row.read_at,
    firstSeenAt: row.first_seen_at,
  }
}
