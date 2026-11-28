import { type Component, Show } from 'solid-js'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { logSlotClick } from '../../lib/analytics.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { CreatorStack, livePop } from '../yogs-pages/schedule/YogsStreamParts.tsx'
import { cn, dataColors, dataFill, dataFillInverted, focusRing, tileSurface } from '../ui/cn'
import { HeadlinerChannelLine } from './HeadlinerChannelLine.tsx'
import { HeadlinerDetailDialog } from './HeadlinerDetailDialog.tsx'
import { useHeadlinerState } from './useHeadlinerState.ts'

/** Height of one row (`min-h-14`); the mobile schedule reserves a day with it. */
export const HEADLINER_ROW_REM = 3.5

/**
 * One headliner in the mobile day list, in the Yogs row layout: a block in the stream colour with the
 * start (LIVE while live; no end, it is unknown), title and channel, then countdown and avatars.
 */
export const HeadlinerMobileRow: Component<{ stream: YogsStream }> = (props) => {
  const stream = () => props.stream
  // The narrow block stacks the day period ("8:00\nPM"), as the Yogs rows do
  const { formatTimeStacked } = useYogsSchedule()
  const { tbd, label, isLive, wentLive, showCountdown, ended, shortCountdown } =
    useHeadlinerState(stream)
  const modal = createModalSignal()

  return (
    <>
      <button
        type="button"
        class={cn(
          tileSurface,
          focusRing,
          'flex min-h-14 w-full overflow-hidden text-left transition-[box-shadow,opacity,scale] duration-200 focus-visible:outline-white',
          'hover:shadow-tile-hover active:scale-[0.98]',
          ended() && 'opacity-80',
        )}
        aria-label={label()}
        onClick={() => {
          logSlotClick(stream())
          modal.open()
        }}
      >
        <span
          class={cn(
            'flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 px-1 py-2 text-center leading-tight tabular-nums whitespace-pre',
            dataFill,
          )}
          style={dataColors(stream().color)}
        >
          <span class="text-xs font-bold">{tbd() ? 'TBD' : formatTimeStacked(stream().start)}</span>
          <Show when={isLive()}>
            {/* On a wrapper, so the pop doesn't replace the pulse */}
            <span class={cn('inline-flex', wentLive() && livePop)}>
              <span
                class={cn(
                  'text-xxs animate-pulse rounded-full px-1.5 font-bold tracking-wide uppercase motion-reduce:animate-none',
                  dataFillInverted,
                )}
              >
                Live
              </span>
            </span>
          </Show>
        </span>
        <span class="flex min-w-0 flex-1 flex-col justify-center px-3 py-2">
          <span class="truncate text-sm leading-tight font-bold uppercase">{stream().title}</span>
          <HeadlinerChannelLine stream={stream()} class="text-fg-muted text-xxs uppercase" />
        </span>
        <span class="text-fg-muted flex shrink-0 flex-col items-end justify-center gap-1 py-2 pr-2">
          <Show when={showCountdown()}>
            <span class="text-xxs font-medium tabular-nums">{shortCountdown()}</span>
          </Show>
          <Show when={stream().creators?.length}>
            <CreatorStack creators={stream().creators!} compact />
          </Show>
        </span>
      </button>
      <HeadlinerDetailDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
