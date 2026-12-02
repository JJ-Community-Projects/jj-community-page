import { type Component, Show } from 'solid-js'
import type { Duration } from 'luxon'
import {
  useIsJJ,
  useJJStartCountdown,
  useNextJJStartDate,
} from '../../../lib/utils/jjDates'
import { cn, tileSurface } from '../../ui/cn'
import { HeaderDonate } from './HeaderDonate'

const units = ['days', 'hours', 'minutes', 'seconds'] as const

/** `2d 18h 49m 58s`; leading zero units are dropped. */
const format = (duration: Duration) => {
  const left = duration.shiftTo(...units)
  const parts = units.map((unit) => ({
    unit,
    value: Math.max(0, Math.floor(left.get(unit))),
  }))
  const first = parts.findIndex((part) => part.value > 0)
  return parts
    .slice(first === -1 ? parts.length - 1 : first)
    .map(
      (part, i) =>
        `${i === 0 ? part.value : String(part.value).padStart(2, '0')}${part.unit[0]}`,
    )
    .join(' ')
}

/**
 * "Countdown to 2026" over the time left, as a tile-coloured chip in the site header: next to the
 * menu button on mobile, top right on desktop. Always counts to the next Jingle Jam (from 15 Dec to
 * next year's) and swaps to HeaderDonate once it starts. Mounted client:only, so the server never
 * renders a frozen time.
 */
export const HeaderCountdown: Component = () => {
  const isJJ = useIsJJ()
  const nextJJStartDate = useNextJJStartDate()
  const countdown = useJJStartCountdown()
  return (
    <Show when={!isJJ()} fallback={<HeaderDonate />}>
      <div
        role="timer"
        aria-label={`Countdown to Jingle Jam ${nextJJStartDate().year}`}
        class={cn(
          tileSurface,
          'rounded-group md:rounded-tile flex flex-col items-end px-2.5 py-1 whitespace-nowrap md:px-3 md:py-1.5',
        )}
      >
        <span class="text-fg-muted text-xxs font-semibold tracking-wide uppercase">
          Countdown to {nextJJStartDate().year}
        </span>
        <span class="text-sm font-semibold tabular-nums md:text-base">
          {format(countdown())}
        </span>
      </div>
    </Show>
  )
}
