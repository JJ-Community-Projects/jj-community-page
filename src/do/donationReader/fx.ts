import { and, eq, sql } from 'drizzle-orm'
import { loggableError } from '../../lib/db/loggableError.ts'
import { fetchLatestRates } from '../../lib/external-apis/frankfurter.ts'
import { FX_RETRY_MS, FX_TTL_MS, META } from './constants.ts'
import { donations } from './db/schema.ts'
import { convertMinor, fxFactor, type ParsedAmount } from './rows.ts'
import type { CampaignStore } from './storage.ts'

// Donation amounts converted to the campaign currency, so amounts in different currencies sort
// and filter together. A row stored without a rate keeps its own amount and `fx_estimated = 1`
// until a rate is known.

/** Rates from the campaign currency (`base`, null while unknown) to other currencies. */
export type Fx = { base: string | null; rates: Record<string, number> }

type CachedRates = { base: string; at: number; rates: Record<string, number> }

/** The amount in the campaign currency; `estimated` when no rate (or no currency) is known. */
export function comparable(amount: ParsedAmount, fx: Fx): { minor: number; estimated: boolean } {
  if (!fx.base) return { minor: amount.minor, estimated: true }
  if (amount.currency === fx.base) return { minor: amount.minor, estimated: false }
  const rate = fx.rates[amount.currency]
  if (rate === undefined) return { minor: amount.minor, estimated: true }
  try {
    return { minor: convertMinor(amount.minor, amount.currency, fx.base, rate), estimated: false }
  } catch {
    return { minor: amount.minor, estimated: true }
  }
}

/**
 * Rates from the campaign currency to `currencies` (and to the currencies of rows stored
 * without a rate), cached in `meta` for FX_TTL_MS. A failed refetch keeps using the old
 * cached rates and is not retried for FX_RETRY_MS. Rows stored without a rate are recomputed
 * as soon as their rate is known.
 */
export async function ratesFor(store: CampaignStore, currencies: string[]): Promise<Fx> {
  const base = store.get(META.currency)
  if (!base) return { base: null, rates: {} }
  const needed = [...new Set([...currencies, ...store.estimatedCurrencies()])].filter(
    (c) => c !== base,
  )
  let rates: Record<string, number> = {}
  if (needed.length > 0) {
    const now = Date.now()
    const cached = readCache(store)
    const fresh = cached?.base === base && now - cached.at < FX_TTL_MS
    if (cached?.base === base) rates = cached.rates
    const missing = needed.filter((c) => !fresh || rates[c] === undefined)
    const failedAt = Number(store.get(META.fxFailedAt) ?? 0)
    if (missing.length > 0 && now - failedAt >= FX_RETRY_MS) {
      try {
        const fetched = await fetchLatestRates(base, [
          ...new Set([...Object.keys(rates), ...needed]),
        ])
        rates = { ...rates, ...fetched }
        store.set(META.fxRates, JSON.stringify({ base, at: now, rates } satisfies CachedRates))
        store.set(META.fxFailedAt, null)
      } catch (error) {
        store.set(META.fxFailedAt, now)
        console.warn('[donation-reader] exchange rates unavailable', base, loggableError(error))
      }
    }
  }
  recomputeEstimated(store, base, rates)
  return { base, rates }
}

/** Unreadable cache: none (refetch). */
function readCache(store: CampaignStore): CachedRates | null {
  try {
    return JSON.parse(store.get(META.fxRates) ?? 'null') as CachedRates | null
  } catch {
    return null
  }
}

/** Fixes rows stored without a rate: one UPDATE per currency that now has one. */
export function recomputeEstimated(
  store: CampaignStore,
  base: string,
  rates: Record<string, number>,
) {
  if (!store.hasEstimated()) return
  const db = store.db
  const estimated = (currency: string) =>
    and(eq(donations.fx_estimated, 1), eq(donations.currency, currency))
  store.transaction(() => {
    db.update(donations)
      .set({ amount_cmp_minor: sql`${donations.amount_minor}`, fx_estimated: 0 })
      .where(estimated(base))
      .run()
    for (const [currency, rate] of Object.entries(rates)) {
      if (currency === base) continue
      let factor: number
      try {
        factor = fxFactor(currency, base, rate)
      } catch {
        continue
      }
      db.update(donations)
        .set({
          amount_cmp_minor: sql`CAST(ROUND(${donations.amount_minor} * ${factor}) AS INTEGER)`,
          fx_estimated: 0,
        })
        .where(estimated(currency))
        .run()
    }
  })
}
