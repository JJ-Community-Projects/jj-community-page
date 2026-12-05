import { ORPCError } from '@orpc/client'
import type { DonationReaderStatus } from '../../../lib/schema/donationReader.ts'
import {
  currencyExponent,
  fromMinorUnits,
} from '../../../lib/services/donationAmount.ts'

/** 18232 GBP -> "£182.32" in the visitor's locale; falls back to "182.32 GBP". */
export function formatAmount(minor: number, currency: string): string {
  try {
    const exponent = currencyExponent(currency)
    const value = fromMinorUnits(minor, currency)
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: exponent,
      maximumFractionDigits: exponent,
    }).format(Number(value))
  } catch {
    return `${minor} ${currency}`
  }
}

/** A stored timestamp (microseconds) -> epoch ms. */
export const timestampMs = (iso: string) => {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? Date.parse(`${iso.slice(0, 23)}Z`) : ms
}

export function formatAbsolute(iso: string): string {
  const ms = timestampMs(iso)
  if (Number.isNaN(ms)) return iso
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  })
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })

/** "just now", "5 minutes ago", "3 hours ago", "yesterday", … */
export function formatRelative(iso: string, now: number): string {
  const ms = timestampMs(iso)
  if (Number.isNaN(ms)) return ''
  const seconds = Math.round((ms - now) / 1000)
  const abs = Math.abs(seconds)
  if (abs < 45) return 'just now'
  if (abs < 3600) return relative.format(Math.round(seconds / 60), 'minute')
  if (abs < 86_400) return relative.format(Math.round(seconds / 3600), 'hour')
  return relative.format(Math.round(seconds / 86_400), 'day')
}

export const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`

export type StatusTone = 'live' | 'neutral' | 'warning'

/** The status pill's text, tone and a longer explanation for its title. */
export function describeStatus(status: DonationReaderStatus): {
  label: string
  tone: StatusTone
  detail?: string
} {
  switch (status.state) {
    case 'live':
      return { label: 'Live', tone: 'live' }
    case 'backfilling':
      return {
        label: `Loading history · ${plural(status.stored, 'donation', 'donations')}`,
        tone: 'neutral',
      }
    case 'retrying': {
      const label =
        status.detail === 'quota'
          ? 'Tiltify limit reached, retrying'
          : status.detail === 'rate-limited'
            ? 'Tiltify is busy, retrying'
            : status.detail === 'tiltify-error'
              ? 'Tiltify error, retrying'
              : 'Retrying'
      return { label, tone: 'warning' }
    }
    case 'rest-only': {
      const detail =
        status.detail === 'no-endpoint'
          ? 'No live connection to Tiltify is set up; new donations are polled.'
          : status.detail === 'capped'
            ? 'The live connection limit is reached; new donations are polled.'
            : status.detail === 'fx-unavailable'
              ? 'Exchange rates are unavailable; new donations are polled.'
              : 'New donations are polled instead of arriving live.'
      return { label: 'Polling only', tone: 'warning', detail }
    }
    case 'idle':
      return { label: 'Idle', tone: 'neutral' }
  }
}

export const errorCode = (error: unknown): string | undefined =>
  error instanceof ORPCError ? error.code : undefined

/** What the reader shows for a failed call. */
export function readerErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case 'FORBIDDEN':
      return "You can't open this campaign."
    case 'UNAUTHORIZED':
      return 'You no longer have access. Log in again to continue.'
    case 'SERVICE_UNAVAILABLE':
      return "Tiltify isn't answering, try again in a minute."
    default:
      return 'Something went wrong. Try again in a moment.'
  }
}

const NO_RETRY = ['FORBIDDEN', 'UNAUTHORIZED', 'BAD_REQUEST', 'NOT_FOUND']

/** TanStack retry: never for errors a retry can't fix, else twice. */
export const retryUnlessFinal = (count: number, error: unknown) => {
  const code = errorCode(error)
  if (code && NO_RETRY.includes(code)) return false
  return count < 2
}
