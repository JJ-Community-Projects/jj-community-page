import { activeMatches, toStoredMatch } from '../../../../do/donationReader/matches.ts'
import { timestampFromMs } from '../../../../do/donationReader/rows.ts'
import type { TiltifyDonationMatchWire } from '../../../schema/donationReader.ts'
import { fromMinorUnits } from '../../../services/donationAmount.ts'
import type { DonationMatchSummary } from './contract.ts'

export const NO_DONATION_MATCH: DonationMatchSummary = {
  active: false,
  multiplier: 1,
  matched: null,
}

/**
 * The campaign's running matches as one ribbon: "N× donation match" with N = 1 + running matches
 * (each one matches every donation), and the money matched so far, summed. Running and "matched
 * so far" follow the donation reader's rules (`activeMatches`). Matches in another currency than
 * the first running one count towards N but not the sum.
 */
export function summarizeDonationMatch(
  wire: readonly TiltifyDonationMatchWire[],
  nowMs: number,
): DonationMatchSummary {
  const fallback = timestampFromMs(nowMs)
  const stored = wire.flatMap((m) => toStoredMatch(m, fallback) ?? [])
  const running = activeMatches(stored, timestampFromMs(nowMs))
  if (running.length === 0) return NO_DONATION_MATCH

  const currency = running[0].currency
  let matchedMinor = 0
  for (const m of running) {
    if (m.currency === currency) matchedMinor += m.matchedMinor
  }

  return {
    active: true,
    multiplier: running.length + 1,
    matched: { value: Number(fromMinorUnits(matchedMinor, currency)), currency },
  }
}

/** Units of each currency per 1 GBP (JingleJamData's rates). */
export type GbpRates = { USD: number; EUR: number }

const perGbp = (currency: string, rates: GbpRates): number | null =>
  currency === 'GBP' ? 1 : currency === 'USD' ? rates.USD : currency === 'EUR' ? rates.EUR : null

/**
 * The matched amount in `target` (via GBP), rounded to pence/cents. An unknown currency or an
 * unusable rate leaves the amount in its own currency.
 */
export function convertDonationMatch(
  summary: DonationMatchSummary,
  target: 'GBP' | 'USD' | 'EUR',
  rates: GbpRates,
): DonationMatchSummary {
  const matched = summary.matched
  if (!matched || matched.currency === target) return summary
  const from = perGbp(matched.currency, rates)
  const to = perGbp(target, rates)
  if (!from || !to || !Number.isFinite(from) || !Number.isFinite(to)) return summary
  const value = Math.round((matched.value / from) * to * 100) / 100
  return { ...summary, matched: { value, currency: target } }
}
