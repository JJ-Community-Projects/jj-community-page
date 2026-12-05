// Frankfurter (https://frankfurter.dev): ECB reference exchange rates, no API key. Rates change
// once per working day, around 16:00 CET.

const LATEST_URL = 'https://api.frankfurter.dev/v1/latest'
/** A hung request must not hold up an ingest or an alarm run. */
const FETCH_TIMEOUT_MS = 5_000

type LatestResponse = {
  base: string
  date: string
  rates: Record<string, number>
}

/** The latest GBP->EUR rate. Throws when the request fails or the answer has no usable rate. */
export async function fetchGbpToEurRate(): Promise<number> {
  const res = await fetch(`${LATEST_URL}?base=GBP&symbols=EUR`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`Frankfurter GBP->EUR: ${res.status} ${res.statusText}`)
  }
  const body = (await res.json()) as Partial<LatestResponse>
  const rate = body.rates?.EUR
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Frankfurter GBP->EUR: no EUR rate in the answer (${body.date ?? 'no date'})`)
  }
  return rate
}

/**
 * The latest rates from `base` to each of `symbols` (units of the symbol per 1 `base`). Only
 * usable rates are returned; a symbol Frankfurter doesn't know is left out. Throws when the
 * request fails or the answer has no usable rate at all.
 */
export async function fetchLatestRates(
  base: string,
  symbols: string[],
): Promise<Record<string, number>> {
  const wanted = [...new Set(symbols.map((s) => s.toUpperCase()))].filter(
    (s) => s !== base.toUpperCase(),
  )
  if (wanted.length === 0) return {}
  const query = `base=${encodeURIComponent(base.toUpperCase())}&symbols=${wanted
    .map((s) => encodeURIComponent(s))
    .join(',')}`
  const res = await fetch(`${LATEST_URL}?${query}`, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new Error(`Frankfurter ${base}: ${res.status} ${res.statusText}`)
  }
  const body = (await res.json()) as Partial<LatestResponse>
  const rates: Record<string, number> = {}
  for (const symbol of wanted) {
    const rate = body.rates?.[symbol]
    if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) rates[symbol] = rate
  }
  if (Object.keys(rates).length === 0) {
    throw new Error(`Frankfurter ${base}: no usable rate in the answer (${body.date ?? 'no date'})`)
  }
  return rates
}
