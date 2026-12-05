// Tiltify sends money as a decimal string ("182.32"). Amounts are stored and compared as integer
// minor units (pence, cents), converted by string handling only: no float math, no rounding.

/** ISO 4217 currencies without minor units. */
const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
])

/** ISO 4217 currencies with three decimals. */
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'])

function normalizeCurrency(currency: string): string {
  const code = currency.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(code)) {
    throw new RangeError(`not a currency code: ${JSON.stringify(currency)}`)
  }
  return code
}

/** Number of minor-unit digits: 0 (JPY), 3 (KWD) or 2 (everything else). */
export function currencyExponent(currency: string): number {
  const code = normalizeCurrency(currency)
  if (ZERO_DECIMAL.has(code)) return 0
  if (THREE_DECIMAL.has(code)) return 3
  return 2
}

/**
 * "182.32" GBP -> 18232, "5" -> 500, "5.1" -> 510, "0.5" -> 50; "500" JPY -> 500. Extra
 * fraction digits are accepted only when they are zeros ("5.000" GBP -> 500). Throws on anything
 * else (empty, "1e3", "1,000", more precision than the currency has, unsafe integers).
 */
export function toMinorUnits(value: string, currency: string): number {
  const exponent = currencyExponent(currency)
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim())
  if (!match) throw new RangeError(`not a decimal amount: ${JSON.stringify(value)}`)
  const [, sign, whole, fraction = ''] = match
  const significant = fraction.slice(0, exponent)
  if (/[^0]/.test(fraction.slice(exponent))) {
    throw new RangeError(
      `${JSON.stringify(value)} has more decimals than ${currency} allows`,
    )
  }
  const minor = Number(whole + significant.padEnd(exponent, '0'))
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`amount out of range: ${JSON.stringify(value)}`)
  }
  return sign === '-' && minor !== 0 ? -minor : minor
}

/** 18232 GBP -> "182.32", 50 -> "0.50", 500 JPY -> "500". Throws on a non-integer. */
export function fromMinorUnits(minor: number, currency: string): string {
  const exponent = currencyExponent(currency)
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`not an integer amount: ${minor}`)
  }
  const sign = minor < 0 ? '-' : ''
  const digits = String(Math.abs(minor))
  if (exponent === 0) return sign + digits
  const padded = digits.padStart(exponent + 1, '0')
  const cut = padded.length - exponent
  return `${sign}${padded.slice(0, cut)}.${padded.slice(cut)}`
}
