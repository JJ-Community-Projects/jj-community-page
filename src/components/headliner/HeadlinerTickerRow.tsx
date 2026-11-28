import { type Component, Show } from 'solid-js'
import { DateTime } from 'luxon'
import type { Stream } from '../../lib/orpc/public/schemas/schedules.ts'
import type { UserDisplay } from '../../lib/orpc/public/schemas/UserDisplaySchema.ts'
import { useNow } from '../../lib/utils/useNow.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { getStreamColor } from '../../functions/jjDatesToColors.ts'
import { ScheduleStreamDetailDialog } from '../features/schedules/common/ScheduleStreamDetailDialog.tsx'
import { Avatar } from '../ui/Avatar'
import {
  cn,
  dataColors,
  dataFill,
  dataFillInverted,
  focusRing,
  tileSurface,
} from '../ui/cn'

interface HeadlinerTickerRowProps {
  stream: Stream
  user?: UserDisplay
  color?: string
}

/**
 * One upcoming headliner in the ticker, in the Yogs mobile row layout: a block in the stream colour
 * (day, start time, LIVE while live), title and subline, then the countdown and the owner's avatar on
 * the right. Opens the stream's detail dialog.
 */
export const HeadlinerTickerRow: Component<HeadlinerTickerRowProps> = (
  props,
) => {
  const modal = createModalSignal()
  const now = useNow()

  const start = () =>
    DateTime.fromJSDate(props.stream.start, { zone: 'utc' }).toLocal()
  const end = () =>
    DateTime.fromJSDate(props.stream.end, { zone: 'utc' }).toLocal()
  const color = () =>
    props.color ??
    getStreamColor(DateTime.fromJSDate(props.stream.start, { zone: 'utc' }))

  // A TBD stream's start / end are placeholders: no countdown, never live
  const isTBD = () => props.stream.isTimeTBD
  const isLive = () => !isTBD() && start() < now() && end() > now()
  const showCountdown = () => !isTBD() && start() > now()

  const day = () => start().toLocaleString({ weekday: 'short' })
  const time = () =>
    isTBD() ? 'TBD' : start().toLocaleString(DateTime.TIME_SIMPLE)

  /** Narrow form as in the Yogs mobile rows: "2d 19h", a ticking "02:14:09" on the day. */
  const countdown = () => {
    const d = start().diff(now())
    return d.as('day') >= 1 ? d.toFormat("d'd' h'h'") : d.toFormat('hh:mm:ss')
  }

  // Untitled headliners carry the owner's name as title: don't repeat it
  const subline = () =>
    [
      props.user?.username !== props.stream.title && props.user?.username,
      props.stream.subtitle,
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <>
      <button
        type="button"
        class={cn(
          tileSurface,
          focusRing,
          'hover:shadow-tile-hover flex min-h-14 w-full min-w-0 items-stretch overflow-hidden text-left transition-[box-shadow,scale] duration-200 focus-visible:outline-white active:scale-[0.98]',
        )}
        onClick={modal.open}
      >
        <span
          class={cn(
            'flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 px-1 py-2 text-center leading-tight tabular-nums',
            dataFill,
          )}
          style={dataColors(color())}
        >
          <span class="text-xxs font-semibold uppercase opacity-90">
            {day()}
          </span>
          <span class="text-xs font-bold whitespace-nowrap">{time()}</span>
          <Show when={isLive()}>
            {/* Inverted colours so the label stands out inside the block */}
            <span
              class={cn(
                'text-xxs animate-pulse rounded-full px-1.5 font-bold tracking-wide uppercase motion-reduce:animate-none',
                dataFillInverted,
              )}
            >
              Live
            </span>
          </Show>
        </span>
        <span class="flex min-w-0 flex-1 flex-col justify-center px-3 py-2">
          <span
            class={cn(
              'text-sm leading-tight font-bold uppercase',
              subline() ? 'truncate' : 'line-clamp-2',
            )}
          >
            {props.stream.title}
          </span>
          <Show when={subline()}>
            <span class="text-fg-muted truncate text-xs uppercase">
              {subline()}
            </span>
          </Show>
        </span>
        <span class="text-fg-muted flex shrink-0 flex-col items-end justify-center gap-1 py-2 pr-2">
          <Show when={showCountdown()}>
            <span class="text-xxs font-medium whitespace-nowrap tabular-nums">
              {countdown()}
            </span>
          </Show>
          <Show when={props.user}>
            {(user) => (
              <Avatar
                src={user().profileImage}
                alt=""
                size="sm"
                fallback={user().username[0]}
              />
            )}
          </Show>
        </span>
      </button>
      <ScheduleStreamDetailDialog
        stream={props.stream}
        modalSignal={modal}
        user={props.user}
        color={color()}
      />
    </>
  )
}
